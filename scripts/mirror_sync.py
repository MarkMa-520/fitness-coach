#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
WorkBuddy cloud <-> 飞书镜像表 同步桥（数据打通 v1）

职责：
  full       W1 首次全量同步 cloud -> 镜像（清 snapshot，保留 AI 草稿）
  pull       W2 增量拉取 cloud -> 镜像（按 mini_record_id / member_id upsert）
  push-draft W3 读取镜像 pending_push 行，生成 push_payload.json 供 WorkBuddy 写入 cloud
  push-ack   W3 按云端写入结果回写镜像 mini_record_id / sync_state / last_sync_at
  probe      只读诊断：字段定义、行数、snapshot / ai / pending_push 分布

云端数据由 WorkBuddy 通过 MCP 导出为 cloud_payload.json；本脚本不接触云端凭据。
飞书 App Secret 从 FEISHU_APP_SECRET 环境变量或同目录 .env.local 读取，绝不写进代码/文档/仓库。
"""

import argparse
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

APP_ID = "cli_aacfa685da399bcf"
APP_TOKEN = "EjdCbTs2qarI4As4ZxLcRd1MnVd"
TABLE_MEMBERS = "tblK95PjdTznfrO1"
TABLE_RECORDS = "tbl6Xy7YFk4GrEZ3"
BASE_URL = "https://open.feishu.cn/open-apis"

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_DIR = SCRIPT_DIR.parent
HANDOFF_DIR = Path(r"D:\1212\协同\任务_数据打通_v1\workbuddy\to_coach")
CACHE_DIR = SCRIPT_DIR / ".sync-cache"
REPORT_PATH = HANDOFF_DIR / "sync_report.json"
ERROR_LOG = HANDOFF_DIR / "sync_error.log"
PAYLOAD_PATH = CACHE_DIR / "cloud_payload.json"
PUSH_PAYLOAD_PATH = CACHE_DIR / "push_payload.json"

IMAGE_RE = re.compile(r"^data:image/[A-Za-z0-9.+-]+;base64,", re.I)
LONG_B64_RE = re.compile(r"[A-Za-z0-9+/=]{1200,}")
MAX_CELL_CHARS = 48000
BATCH_SIZE = 100


def now_iso():
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).isoformat(timespec="seconds")


def log_error(command, message, extra=None):
    HANDOFF_DIR.mkdir(parents=True, exist_ok=True)
    entry = {"at": now_iso(), "command": command, "error": str(message)}
    if extra:
        entry["extra"] = extra
    with open(ERROR_LOG, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def load_secret():
    val = os.environ.get("FEISHU_APP_SECRET", "").strip()
    if val:
        return val
    for candidate in (SCRIPT_DIR / ".env.local", SCRIPT_DIR.parent / ".env.local", HANDOFF_DIR.parent / ".env.local"):
        if not candidate.exists():
            continue
        for line in candidate.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip().lstrip("export ") == "FEISHU_APP_SECRET":
                val = v.strip().strip('"').strip("'")
                if val:
                    return val
    return ""


class FeishuError(RuntimeError):
    def __init__(self, code, msg, path=""):
        super().__init__("feishu code=%s msg=%s path=%s" % (code, msg, path))
        self.code = code
        self.msg = msg
        self.path = path


class FeishuClient:
    def __init__(self, secret):
        self.secret = secret
        self.token = ""

    def request(self, method, path, body=None, retry=3):
        url = BASE_URL + path
        headers = {"Content-Type": "application/json; charset=utf-8"}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        for attempt in range(retry):
            req = urllib.request.Request(url, data=data, headers=headers, method=method)
            try:
                with urllib.request.urlopen(req, timeout=30) as resp:
                    result = json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as e:
                raw = e.read().decode("utf-8", errors="replace")
                try:
                    result = json.loads(raw)
                except Exception:
                    raise FeishuError(e.code, raw[:300], path)
            except Exception as e:
                if attempt + 1 < retry:
                    time.sleep(1.5 * (attempt + 1))
                    continue
                raise FeishuError("NETWORK", str(e), path)
            code = result.get("code", 0)
            if code == 0:
                return result["data"] if "data" in result else result
            if code in (99991663, 99991665, 99991661) and path.startswith("/auth/"):
                raise FeishuError(code, result.get("msg", ""), path)
            if code == 99991663 and self.token:
                self.token = ""
                self.get_token()
                headers["Authorization"] = "Bearer " + self.token
                continue
            if code in (429, 99991400) and attempt + 1 < retry:
                time.sleep(2 * (attempt + 1))
                continue
            raise FeishuError(code, result.get("msg", ""), path)
        raise FeishuError("RETRY_EXHAUSTED", path, path)

    def get_token(self):
        data = self.request("POST", "/auth/v3/tenant_access_token/internal",
                            {"app_id": APP_ID, "app_secret": self.secret})
        self.token = data.get("tenant_access_token", "")
        if not self.token:
            raise FeishuError("NO_TOKEN", "tenant_access_token 为空", "/auth/")
        return self.token

    def fields(self, table_id):
        path = "/bitable/v1/apps/%s/tables/%s/fields" % (APP_TOKEN, table_id)
        data = self.request("GET", path + "?page_size=100")
        return {item["field_name"]: item.get("type", 1) for item in data.get("items", [])}

    def list_records(self, table_id):
        """GET /records 分页读取；POST /records/search 在本表会返回重复 page_token 导致死循环。"""
        path = "/bitable/v1/apps/%s/tables/%s/records" % (APP_TOKEN, table_id)
        rows, page_token, seen_tokens = [], "", set()
        while True:
            if page_token in seen_tokens:
                break
            seen_tokens.add(page_token)
            url = path + "?page_size=100"
            if page_token:
                url += "&page_token=" + urllib.parse.quote(page_token)
            data = self.request("GET", url)
            rows.extend(data.get("items", []))
            next_token = data.get("page_token", "")
            if not next_token or not data.get("has_more"):
                break
            page_token = next_token
        return rows

    def batch_create(self, table_id, records):
        path = "/bitable/v1/apps/%s/tables/%s/records/batch_create" % (APP_TOKEN, table_id)
        for i in range(0, len(records), BATCH_SIZE):
            chunk = records[i:i + BATCH_SIZE]
            self.request("POST", path, {"records": [{"fields": r} for r in chunk]})

    def batch_update(self, table_id, records):
        path = "/bitable/v1/apps/%s/tables/%s/records/batch_update" % (APP_TOKEN, table_id)
        for i in range(0, len(records), BATCH_SIZE):
            chunk = records[i:i + BATCH_SIZE]
            self.request("POST", path, {"records": [{"record_id": rid, "fields": fields}
                                                   for rid, fields in chunk]})

    def batch_delete(self, table_id, record_ids):
        path = "/bitable/v1/apps/%s/tables/%s/records/batch_delete" % (APP_TOKEN, table_id)
        for i in range(0, len(record_ids), BATCH_SIZE):
            chunk = record_ids[i:i + BATCH_SIZE]
            self.request("POST", path, {"records": chunk})


class CloudClient:
    """通过本机已授权的 WorkBuddy MCP 服务读写云数据库，不落盘任何凭据。"""

    APP_ID = "wbapp_wsiWK12nBSC1UQ7vT68Uoq"

    def __init__(self):
        raw = os.environ.get("CODEBUDDY_MCP_CONFIG", "")
        if not raw:
            raise RuntimeError("CODEBUDDY_MCP_CONFIG 不存在：请在 WorkBuddy 会话环境中运行同步脚本")
        cfg = json.loads(raw)
        server = cfg.get("mcpServers", {}).get("genie-baas", {})
        url = server.get("url", "")
        if not url:
            raise RuntimeError("本机 genie-baas 服务未就绪")
        self.url = url
        self.headers = {**server.get("headers", {}),
                        "Content-Type": "application/json",
                        "Accept": "application/json, text/event-stream"}
        self._seq = 100

    def query(self, sql, mode="read", parameters=None):
        self._seq += 1
        args = {"applicationId": self.APP_ID, "mode": mode, "sql": sql}
        if parameters is not None:
            args["parameters"] = parameters
        body = {"jsonrpc": "2.0", "id": self._seq, "method": "tools/call",
                "params": {"name": "workbuddy_cloudservice_db_exec_sql", "arguments": args}}
        req = urllib.request.Request(self.url, data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                                     headers=self.headers, method="POST")
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read().decode("utf-8")
        lines = [l[6:] for l in raw.splitlines() if l.startswith("data: ")]
        data = json.loads(lines[0]) if lines else json.loads(raw)
        if "error" in data:
            raise RuntimeError("云端调用失败：%s" % data["error"])
        result = data.get("result", {})
        if result.get("isError"):
            raise RuntimeError("云端执行失败：%s" % result.get("content"))
        text = result.get("content", [{}])[0].get("text", "[]")
        try:
            return json.loads(text)
        except Exception:
            return text


def fetch_cloud_payload(cloud, save=True):
    """从云端拉取全量 members / records / member_claims。"""
    members = cloud.query("SELECT id, owner_id, data, created_at FROM members ORDER BY id")
    records = cloud.query("SELECT id, owner_id, kind, member_id, data, created_at FROM records ORDER BY id")
    claims = cloud.query("SELECT member_id, owner_id FROM member_claims")
    payload = {"fetched_at": now_iso(), "members": members, "records": records, "member_claims": claims}
    if save:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        PAYLOAD_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def field_text(value):
    """飞书 Bitable 文本字段可能返回 [{"text":"...","type":"text"}]，需解包。"""
    if value is None:
        return ""
    if isinstance(value, list):
        return "".join(field_text(v) for v in value)
    if isinstance(value, dict):
        if "text" in value:
            return str(value.get("text") or "")
        if "name" in value:
            return str(value.get("name") or "")
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return str(value)


def fields_equal(existing_fields, new_fields):
    """增量拉取时跳过无实质变化的更新，避免无意义批量写入。"""
    for k, v in new_fields.items():
        if k in ("last_sync_at", "updated_at"):
            continue
        if field_text(existing_fields.get(k, "")) != field_text(v):
            return False
    return True


def strip_images(obj, flags=None):
    """剥离 base64 图片，只留占位符与 hasImage 标记；防止单元格超长。"""
    flags = flags if flags is not None else {"hasImage": False, "truncated": False}
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            if isinstance(v, str) and IMAGE_RE.match(v):
                out[k] = "[IMAGE_OMITTED]"
                flags["hasImage"] = True
            elif isinstance(v, str) and LONG_B64_RE.search(v):
                out[k] = LONG_B64_RE.sub("[LONG_B64_OMITTED]", v)
                flags["hasImage"] = True
            else:
                out[k] = strip_images(v, flags)
        if flags["hasImage"] and "hasImage" not in out:
            out["hasImage"] = True
        return out
    if isinstance(obj, list):
        return [strip_images(x, flags) for x in obj]
    if isinstance(obj, str):
        if IMAGE_RE.match(obj):
            flags["hasImage"] = True
            return "[IMAGE_OMITTED]"
        if LONG_B64_RE.search(obj):
            flags["hasImage"] = True
            return LONG_B64_RE.sub("[LONG_B64_OMITTED]", obj)
        return obj
    return obj


def safe_json_cell(obj, warnings, label):
    flags = {"hasImage": False, "truncated": False}
    cleaned = strip_images(obj, flags)
    if flags["hasImage"] and isinstance(cleaned, dict):
        cleaned["hasImage"] = True
    text = json.dumps(cleaned, ensure_ascii=False, separators=(",", ":"))
    if len(text) > MAX_CELL_CHARS:
        text = text[:MAX_CELL_CHARS - 30] + '"}'
        warnings.append("%s data 超长已截断至 %d 字符" % (label, MAX_CELL_CHARS))
    return text


def derive_date(data, kind):
    for key in ("date", "planDate", "startDate", "testDate", "sleepDate", "createdAt"):
        v = data.get(key)
        if v:
            s = str(v)[:10]
            if re.match(r"^\d{4}-\d{2}-\d{2}$", s):
                return s
    return ""


def derive_summary(data, kind, name=""):
    if kind == "plan":
        return "%s｜%s" % (data.get("name") or data.get("title") or "未命名计划",
                          data.get("status") or "draft")
    if kind == "diet":
        return "%s %s %s" % (derive_date(data, kind), data.get("meal", ""), data.get("content", ""))
    if kind == "log":
        return "%s %s %s分钟" % (derive_date(data, kind), data.get("name", ""), data.get("duration", ""))
    if kind in ("assessment", "assessment_upload"):
        return "%s 体测%s" % (derive_date(data, kind), data.get("weight", ""))
    if kind == "sleep":
        return "%s 睡眠 %s" % (derive_date(data, kind), data.get("quality", ""))
    if kind == "feedback":
        return "%s %s" % (derive_date(data, kind), str(data.get("content", ""))[:60])
    return name or derive_date(data, kind)


def derive_record_status(data, kind):
    if kind == "plan":
        return data.get("status") or "draft"
    if kind in ("diet", "log"):
        return "reviewed" if data.get("reviewed") is True else "pending"
    if kind == "assessment_upload":
        return data.get("status") or "pending"
    if kind == "feedback":
        return data.get("status") or "open"
    return data.get("status") or ""


def derive_reviewed(data, kind):
    if kind in ("diet", "log"):
        return "true" if data.get("reviewed") is True else "false"
    if kind == "assessment_upload":
        return "true" if derive_record_status(data, kind) == "reviewed" else "false"
    return "false"


def build_member_fields(row, claims_map, now, field_types, warnings):
    data = row.get("data") or {}
    if isinstance(data, str):
        try:
            data = json.loads(data)
        except Exception:
            data = {}
    mid = row.get("id") or data.get("memberId") or ""
    raw = {
        "member_id": mid,
        "name": data.get("name") or data.get("nickname") or "",
        "owner_id": row.get("owner_id") or "",
        "data": safe_json_cell(data, warnings, "member %s" % mid),
        "coach_name": data.get("coachName") or "",
        "status": data.get("status") or "",
        "phone": data.get("phone") or "",
        "bind_code": data.get("bindCode") or "",
        "feishu_open_id": data.get("feishuOpenId") or "",
        "wx_openid": claims_map.get(mid, ""),
        "wechat_id": data.get("wxOpenid") or "",
        "created_at": row.get("created_at") or "",
        "updated_at": row.get("updated_at") or now,
        "sync_state": "synced",
        "last_sync_at": now,
    }
    return coerce(raw, field_types)


def build_record_fields(row, name_map, now, field_types, warnings):
    data = row.get("data") or {}
    if isinstance(data, str):
        try:
            data = json.loads(data)
        except Exception:
            data = {}
    kind = row.get("kind") or ""
    rid = row.get("id") or ""
    mid = row.get("member_id") or ""
    status = derive_record_status(data, kind)
    plan_type = ""
    if kind == "plan":
        plan_type = data.get("planType") or ("phase" if str(data.get("sourceTable", "")).find("阶段") >= 0 else "daily")
    raw = {
        "mini_record_id": rid,
        "member_id": mid,
        "kind": kind,
        "status": status,
        "data": safe_json_cell(data, warnings, "record %s" % rid),
        "created_at": row.get("created_at") or "",
        "updated_at": data.get("updatedAt") or row.get("updated_at") or now,
        "owner_id": row.get("owner_id") or "",
        "origin": "workbuddy",
        "sync_state": "synced",
        "member_name": data.get("memberName") or name_map.get(mid, ""),
        "date": derive_date(data, kind),
        "summary": derive_summary(data, kind, data.get("name") or ""),
        "reviewed": derive_reviewed(data, kind),
        "review_note": data.get("reviewNote") or data.get("coachFeedback") or "",
        "plan_type": plan_type,
        "title": (data.get("name") or data.get("title") or "") if kind == "plan" else "",
        "last_sync_at": now,
    }
    return coerce(raw, field_types)


def coerce(fields, field_types):
    """按飞书字段类型转换；未定义在表中的字段直接丢弃。"""
    out = {}
    for key, val in fields.items():
        if field_types and key not in field_types:
            continue
        ftype = field_types.get(key, 1) if field_types else 1
        if val is None:
            continue
        if ftype == 1:  # 文本
            out[key] = field_text(val)
        elif ftype == 2:  # 数字
            try:
                out[key] = float(val) if str(val).strip() else None
            except Exception:
                continue
            if out[key] is None:
                del out[key]
        elif ftype == 7:  # 复选框
            out[key] = val is True or str(val).lower() in ("true", "1", "yes")
        elif ftype in (3, 4):  # 单选/多选
            out[key] = field_text(val)
        elif ftype == 5:  # 日期：毫秒时间戳
            try:
                s = str(val)
                if re.match(r"^\d{13}$", s):
                    out[key] = int(s)
                elif s:
                    d = dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
                    out[key] = int(d.timestamp() * 1000)
            except Exception:
                continue
        else:
            out[key] = field_text(val)
    return out


def fval(row, key):
    v = (row.get("fields") or {}).get(key, "")
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, list):
        return ",".join(field_text(x) for x in v)
    return field_text(v)


def is_snapshot(row):
    return fval(row, "sync_state").lower() == "snapshot" or fval(row, "origin").lower() == "snapshot"


def is_pending_push(row):
    return fval(row, "sync_state").lower() == "pending_push"


def is_ai_row(row):
    return fval(row, "origin").lower() == "ai" or is_pending_push(row)


def parse_json_cell(text):
    if isinstance(text, (dict, list)):
        return text
    try:
        return json.loads(text or "{}")
    except Exception:
        return {}


def write_report(report):
    HANDOFF_DIR.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    hist = HANDOFF_DIR / ("sync_report_%s.json" % dt.datetime.now().strftime("%Y%m%d_%H%M"))
    hist.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def empty_counts():
    return {"cloud": 0, "mirror": 0, "created": 0, "updated": 0,
            "snapshot_deleted": 0, "skipped_ai": 0, "errors": []}


def load_payload(path):
    p = Path(path) if path else PAYLOAD_PATH
    if not p.exists():
        raise RuntimeError("云端数据文件不存在：%s（请先由 WorkBuddy 通过 MCP 导出）" % p)
    payload = json.loads(p.read_text(encoding="utf-8"))
    if "members" not in payload or "records" not in payload:
        raise RuntimeError("云端数据文件缺少 members / records 字段")
    return payload


def build_claims_map(payload):
    out = {}
    for c in payload.get("member_claims") or []:
        mid = c.get("member_id") or ""
        oid = c.get("owner_id") or ""
        if mid and oid:
            out[mid] = oid
    for m in payload.get("members") or []:
        mid = m.get("id") or ""
        bound = (m.get("data") or {}).get("boundOpenid") or ""
        if mid and bound and mid not in out:
            out[mid] = bound
    return out


def is_published(data, kind=""):
    """云端是否已由教练确认/发布；已发布的以云端为准。"""
    if not isinstance(data, dict):
        return False
    if data.get("reviewed") is True:
        return True
    status = data.get("status")
    if kind == "plan":
        return status in ("active", "archived")
    return status in ("reviewed", "resolved")


def merge_preserve_images(cloud_data, mirror_data):
    """镜像占位符绝不覆盖云端原图；镜像不存在的字段不删除云端字段。"""
    out = dict(cloud_data or {})
    for k, v in (mirror_data or {}).items():
        if k == "hasImage":
            continue
        if isinstance(v, str) and (v == "[IMAGE_OMITTED]" or "[LONG_B64_OMITTED]" in v):
            continue
        out[k] = v
    return out


def gen_bind_code(existing_codes):
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    import random
    while True:
        code = "".join(random.choice(alphabet) for _ in range(8))
        if code not in existing_codes:
            return code


def cmd_fetch_cloud(args):
    cloud = CloudClient()
    payload = fetch_cloud_payload(cloud)
    print(json.dumps({
        "fetched_at": payload["fetched_at"],
        "members": len(payload["members"]),
        "records": len(payload["records"]),
        "claims": len(payload["member_claims"]),
        "payload": str(PAYLOAD_PATH),
    }, ensure_ascii=False, indent=2))
    return payload


def cmd_dedupe(client, args):
    """清理镜像记录表中 mini_record_id 重复的行（保留每组最早一条，AI/pending_push 不动）。"""
    rows = client.list_records(TABLE_RECORDS)
    groups = {}
    for row in rows:
        if is_ai_row(row) or is_pending_push(row):
            continue
        key = fval(row, "mini_record_id")
        if not key:
            continue
        groups.setdefault(key, []).append(row)
    to_delete = []
    for key, group in groups.items():
        if len(group) <= 1:
            continue
        group.sort(key=lambda r: (fval(r, "created_at"), r["record_id"]))
        to_delete.extend(r["record_id"] for r in group[1:])
    if to_delete:
        client.batch_delete(TABLE_RECORDS, to_delete)
    final = client.list_records(TABLE_RECORDS)
    out = {"run_at": now_iso(), "status": "ok", "direction": "dedupe",
           "duplicates_deleted": len(to_delete), "mirror_records": len(final)}
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return out


def cmd_probe(client, args):
    mf = client.fields(TABLE_MEMBERS)
    rf = client.fields(TABLE_RECORDS)
    mrows = client.list_records(TABLE_MEMBERS)
    rrows = client.list_records(TABLE_RECORDS)
    summary = {
        "run_at": now_iso(),
        "status": "ok",
        "direction": "probe",
        "members": {
            "mirror": len(mrows),
            "snapshot": sum(1 for r in mrows if is_snapshot(r)),
            "pending_push": sum(1 for r in mrows if is_pending_push(r)),
            "ai": sum(1 for r in mrows if is_ai_row(r)),
            "fields": sorted(mf.keys()),
        },
        "records": {
            "mirror": len(rrows),
            "snapshot": sum(1 for r in rrows if is_snapshot(r)),
            "pending_push": sum(1 for r in rrows if is_pending_push(r)),
            "ai": sum(1 for r in rrows if is_ai_row(r)),
            "fields": sorted(rf.keys()),
        },
        "pushed": {"members": 0, "plans": 0, "reviews": 0, "other": 0, "errors": []},
        "errors": [],
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return summary


def cmd_sync(client, args, full):
    command = "full" if full else "pull"
    payload = load_payload(args.payload)
    cloud_members = payload["members"]
    cloud_records = payload["records"]
    claims_map = build_claims_map(payload)
    now = now_iso()
    warnings = []
    report = {
        "run_at": now,
        "status": "ok",
        "direction": "full" if full else "cloud_to_mirror",
        "members": empty_counts(),
        "records": empty_counts(),
        "pushed": {"members": 0, "plans": 0, "reviews": 0, "other": 0, "errors": []},
        "errors": [],
    }
    report["members"]["cloud"] = len(cloud_members)
    report["records"]["cloud"] = len(cloud_records)

    mf = client.fields(TABLE_MEMBERS)
    rf = client.fields(TABLE_RECORDS)
    mrows = client.list_records(TABLE_MEMBERS)
    rrows = client.list_records(TABLE_RECORDS)

    m_by_id = {fval(r, "member_id"): r for r in mrows}
    r_by_id = {fval(r, "mini_record_id"): r for r in rrows}
    name_map = {fval(r, "member_id"): fval(r, "name") for r in mrows}
    cloud_m_by_id = {str(r.get("id") or ""): r for r in cloud_members}
    cloud_r_by_id = {str(r.get("id") or ""): r for r in cloud_records}

    # 1) 全量模式：仅清 snapshot 行，保留 origin='ai' / pending_push
    if full:
        m_del = [r["record_id"] for r in mrows if is_snapshot(r)]
        r_del = [r["record_id"] for r in rrows if is_snapshot(r)]
        if m_del:
            client.batch_delete(TABLE_MEMBERS, m_del)
        if r_del:
            client.batch_delete(TABLE_RECORDS, r_del)
        report["members"]["snapshot_deleted"] = len(m_del)
        report["records"]["snapshot_deleted"] = len(r_del)
        mrows = [r for r in mrows if not is_snapshot(r)]
        rrows = [r for r in rrows if not is_snapshot(r)]
        m_by_id = {fval(r, "member_id"): r for r in mrows}
        r_by_id = {fval(r, "mini_record_id"): r for r in rrows}

    # 2) upsert 会员
    m_create, m_update = [], []
    for row in cloud_members:
        mid = str(row.get("id") or "")
        existing = m_by_id.get(mid)
        if existing and is_ai_row(existing) and not full:
            report["members"]["skipped_ai"] += 1
            continue
        fields = build_member_fields(row, claims_map, now, mf, warnings)
        if existing:
            if not full and fields_equal(existing.get("fields") or {}, fields):
                continue
            m_update.append((existing["record_id"], fields))
        else:
            m_create.append(fields)
    if m_create:
        client.batch_create(TABLE_MEMBERS, m_create)
    if m_update:
        client.batch_update(TABLE_MEMBERS, m_update)
    report["members"]["created"] = len(m_create)
    report["members"]["updated"] = len(m_update)

    # 3) upsert 记录
    r_create, r_update = [], []
    for row in cloud_records:
        rid = str(row.get("id") or "")
        existing = r_by_id.get(rid)
        if existing and is_ai_row(existing) and not full:
            c_row = cloud_r_by_id.get(rid)
            c_data = (c_row or {}).get("data") or {}
            if not is_published(c_data, row.get("kind") or ""):
                report["records"]["skipped_ai"] += 1
                continue
            fields = build_record_fields(row, name_map, now, rf, warnings)
            fields["origin"] = "workbuddy"
            client.batch_update(TABLE_RECORDS, [(existing["record_id"], fields)])
            report["records"]["updated"] += 1
            continue
        fields = build_record_fields(row, name_map, now, rf, warnings)
        if existing:
            if not full and fields_equal(existing.get("fields") or {}, fields):
                continue
            r_update.append((existing["record_id"], fields))
        else:
            r_create.append(fields)
    if r_create:
        client.batch_create(TABLE_RECORDS, r_create)
    if r_update:
        client.batch_update(TABLE_RECORDS, r_update)
    report["records"]["created"] = len(r_create)
    report["records"]["updated"] = len(r_update)

    final_m = client.list_records(TABLE_MEMBERS)
    final_r = client.list_records(TABLE_RECORDS)
    report["members"]["mirror"] = len(final_m)
    report["records"]["mirror"] = len(final_r)
    report["errors"] = warnings
    if warnings:
        report["status"] = "partial"
    write_report(report)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return report


def cmd_push_draft(client, args):
    """读取 pending_push 行生成 push_payload.json，供 WorkBuddy 通过 MCP 写入 cloud。"""
    now = now_iso()
    mrows = client.list_records(TABLE_MEMBERS)
    rrows = client.list_records(TABLE_RECORDS)
    pending_m = [r for r in mrows if is_pending_push(r)]
    pending_r = [r for r in rrows if is_pending_push(r)]

    members_out = []
    for r in pending_m:
        data = parse_json_cell(fval(r, "data"))
        members_out.append({
            "mirror_record_id": r["record_id"],
            "member_id": fval(r, "member_id"),
            "owner_id": fval(r, "owner_id"),
            "origin": fval(r, "origin"),
            "updated_at": fval(r, "updated_at"),
            "data": data,
            "bind_code": fval(r, "bind_code") or data.get("bindCode") or "",
        })

    records_out = []
    for r in pending_r:
        data = parse_json_cell(fval(r, "data"))
        kind = fval(r, "kind")
        records_out.append({
            "mirror_record_id": r["record_id"],
            "mini_record_id": fval(r, "mini_record_id"),
            "member_id": fval(r, "member_id"),
            "owner_id": fval(r, "owner_id"),
            "kind": kind,
            "origin": fval(r, "origin"),
            "status": fval(r, "status"),
            "reviewed": fval(r, "reviewed"),
            "review_note": fval(r, "review_note"),
            "created_at": fval(r, "created_at"),
            "updated_at": fval(r, "updated_at"),
            "data": data,
        })

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    payload = {"generated_at": now, "members": members_out, "records": records_out}
    PUSH_PAYLOAD_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    plans = sum(1 for r in records_out if r["kind"] == "plan")
    reviews = sum(1 for r in records_out if r["review_note"] and r["origin"] == "ai")
    other = len(records_out) - plans - reviews
    report = {
        "run_at": now,
        "status": "ok",
        "direction": "mirror_to_cloud",
        "members": {"cloud": 0, "mirror": len(final_m), "created": 0, "updated": 0, "snapshot_deleted": 0},
        "records": {"cloud": 0, "mirror": len(final_r), "created": 0, "updated": 0, "snapshot_deleted": 0},
        "pushed": {"members": len(members_out), "plans": plans, "reviews": reviews, "other": other, "errors": []},
        "errors": [],
    }
    write_report(report)
    print(json.dumps({"report": report, "push_payload": str(PUSH_PAYLOAD_PATH)}, ensure_ascii=False, indent=2))
    return report


def cmd_push_ack(client, args):
    """按 WorkBuddy 云端写回结果，回写镜像表 mini_record_id / sync_state / last_sync_at。"""
    ack_path = Path(args.ack)
    if not ack_path.exists():
        raise RuntimeError("回执文件不存在：%s" % ack_path)
    ack = json.loads(ack_path.read_text(encoding="utf-8"))
    now = now_iso()
    m_updates, r_updates = [], []
    errors = []
    for item in ack.get("members") or []:
        if item.get("status") != "ok":
            errors.append("member %s: %s" % (item.get("member_id"), item.get("error", "failed")))
            continue
        fields = coerce({"sync_state": "synced", "last_sync_at": now, "updated_at": now}, client.fields(TABLE_MEMBERS))
        m_updates.append((item["mirror_record_id"], fields))
    for item in ack.get("records") or []:
        if item.get("status") != "ok":
            errors.append("record %s: %s" % (item.get("mirror_record_id"), item.get("error", "failed")))
            continue
        raw = {"sync_state": "synced", "last_sync_at": now, "updated_at": now}
        if item.get("mini_record_id"):
            raw["mini_record_id"] = item["mini_record_id"]
        if item.get("data") is not None:
            raw["data"] = safe_json_cell(item["data"], errors, "ack %s" % item.get("mini_record_id"))
            raw["status"] = derive_record_status(item["data"], item.get("kind", ""))
            raw["reviewed"] = derive_reviewed(item["data"], item.get("kind", ""))
        r_updates.append((item["mirror_record_id"], coerce(raw, client.fields(TABLE_RECORDS))))
    if m_updates:
        client.batch_update(TABLE_MEMBERS, m_updates)
    if r_updates:
        client.batch_update(TABLE_RECORDS, r_updates)
    report = {
        "run_at": now,
        "status": "partial" if errors else "ok",
        "direction": "mirror_to_cloud",
        "members": {"cloud": 0, "mirror": 0, "created": 0, "updated": len(m_updates), "snapshot_deleted": 0},
        "records": {"cloud": 0, "mirror": 0, "created": 0, "updated": len(r_updates), "snapshot_deleted": 0},
        "pushed": {"members": len(m_updates), "plans": 0, "reviews": 0, "other": 0, "errors": errors},
        "errors": errors,
    }
    write_report(report)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return report


def cmd_full_sync(client, args):
    """W1：拉云端全量 + 清 snapshot + 写镜像。"""
    cloud = CloudClient()
    payload = fetch_cloud_payload(cloud)
    ns = argparse.Namespace(payload=str(PAYLOAD_PATH))
    return cmd_sync(client, ns, full=True)


def cmd_pull_cloud(client, args):
    """W2：拉云端全量 + 增量 upsert 镜像。"""
    cloud = CloudClient()
    payload = fetch_cloud_payload(cloud)
    ns = argparse.Namespace(payload=str(PAYLOAD_PATH))
    return cmd_sync(client, ns, full=False)


def cmd_push_cloud(client, args):
    """W3：镜像 pending_push -> cloud，并按冲突规则回写镜像。"""
    cloud = CloudClient()
    now = now_iso()
    warnings = []
    report = {
        "run_at": now,
        "status": "ok",
        "direction": "mirror_to_cloud",
        "members": empty_counts(),
        "records": empty_counts(),
        "pushed": {"members": 0, "plans": 0, "reviews": 0, "other": 0, "errors": []},
        "errors": [],
    }
    mrows = client.list_records(TABLE_MEMBERS)
    rrows = client.list_records(TABLE_RECORDS)
    pending_m = [r for r in mrows if is_pending_push(r)]
    pending_r = [r for r in rrows if is_pending_push(r)]
    mf = client.fields(TABLE_MEMBERS)
    rf = client.fields(TABLE_RECORDS)

    cloud_members = cloud.query("SELECT id, owner_id, data, created_at FROM members")
    cloud_records = cloud.query("SELECT id, owner_id, kind, member_id, data, created_at FROM records")
    cm_by_id = {str(r.get("id") or ""): r for r in cloud_members}
    cr_by_id = {str(r.get("id") or ""): r for r in cloud_records}
    owner_by_member = {str(r.get("id") or ""): r.get("owner_id") or "" for r in cloud_members}
    existing_codes = {str((r.get("data") or {}).get("bindCode") or "") for r in cloud_members}

    # 1) 会员 pending_push
    m_updates = []
    for row in pending_m:
        mid = fval(row, "member_id")
        m_data = parse_json_cell(fval(row, "data"))
        c_row = cm_by_id.get(mid)
        if c_row:
            c_data = c_row.get("data") or {}
            merged = dict(c_data)
            for k in ("feishuOpenId", "wxOpenid", "note", "goals", "bindCode"):
                if m_data.get(k):
                    merged[k] = m_data[k]
            cloud.query("UPDATE members SET data=$1::jsonb WHERE id=$2 RETURNING id",
                        mode="write", parameters=[json.dumps(merged, ensure_ascii=False), mid])
            final_data = merged
            action = "updated"
        else:
            if not m_data.get("bindCode"):
                m_data["bindCode"] = gen_bind_code(existing_codes)
                existing_codes.add(m_data["bindCode"])
            owner_id = fval(row, "owner_id") or ""
            if not owner_id:
                profiles = cloud.query("SELECT owner_id FROM profiles WHERE role='coach' AND status='active' LIMIT 1")
                owner_id = profiles[0]["owner_id"] if profiles else ""
            if not mid or not owner_id:
                warnings.append("member %s 缺少 member_id 或 owner_id，跳过" % mid)
                continue
            cloud.query("INSERT INTO members (id, owner_id, data, created_at) VALUES ($1,$2,$3::jsonb,now()) RETURNING id",
                        mode="write", parameters=[mid, owner_id, json.dumps(m_data, ensure_ascii=False)])
            final_data = m_data
            action = "created"
        fields = build_member_fields({"id": mid, "owner_id": c_row.get("owner_id") if c_row else owner_id,
                                      "data": final_data, "created_at": fval(row, "created_at"),
                                      "updated_at": now}, {}, now, mf, warnings)
        m_updates.append((row["record_id"], fields))
        report["pushed"]["members"] += 1
        report["members"][action] += 1

    # 2) 记录 pending_push
    r_updates = []
    for row in pending_r:
        rid = fval(row, "mini_record_id")
        kind = fval(row, "kind")
        mid = fval(row, "member_id")
        m_data = parse_json_cell(fval(row, "data"))
        c_row = cr_by_id.get(rid)
        cloud_data = (c_row or {}).get("data") or {}
        mirror_ts = fval(row, "updated_at")
        cloud_ts = str(cloud_data.get("updatedAt") or (c_row or {}).get("created_at") or "")

        # 云端已确认/发布：以云端为准，回写镜像，不推送
        if c_row and is_published(cloud_data, kind):
            fields = build_record_fields(c_row, name_map_from_rows(mrows), now, rf, warnings)
            fields["origin"] = "workbuddy"
            r_updates.append((row["record_id"], fields))
            warnings.append("record %s 云端已确认/发布，以云端为准回写镜像" % (rid or row["record_id"]))
            continue
        # 云端更新时间更新：以云端为准
        if c_row and mirror_ts and cloud_ts and mirror_ts < cloud_ts:
            fields = build_record_fields(c_row, name_map_from_rows(mrows), now, rf, warnings)
            fields["origin"] = "workbuddy"
            r_updates.append((row["record_id"], fields))
            warnings.append("record %s 云端 updated_at 更新，以云端为准" % rid)
            continue

        final_data = merge_preserve_images(cloud_data, m_data) if c_row else m_data
        if c_row:
            cloud.query("UPDATE records SET data=$1::jsonb WHERE id=$2 RETURNING id",
                        mode="write", parameters=[json.dumps(final_data, ensure_ascii=False), int(rid)])
            new_id = rid
            report["records"]["updated"] += 1
        else:
            owner_id = fval(row, "owner_id") or owner_by_member.get(mid, "")
            if not owner_id:
                profiles = cloud.query("SELECT owner_id FROM profiles WHERE role='coach' AND status='active' LIMIT 1")
                owner_id = profiles[0]["owner_id"] if profiles else ""
            created = fval(row, "created_at") or now
            res = cloud.query(
                "INSERT INTO records (owner_id, kind, member_id, data, created_at) VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING id",
                mode="write",
                parameters=[owner_id, kind, mid or None, json.dumps(final_data, ensure_ascii=False), created])
            new_id = str(res[0]["id"]) if res else ""
            report["records"]["created"] += 1
        fields = build_record_fields({"id": new_id, "owner_id": owner_by_member.get(mid, fval(row, "owner_id")),
                                      "kind": kind, "member_id": mid, "data": final_data,
                                      "created_at": fval(row, "created_at") or now, "updated_at": now},
                                     name_map_from_rows(mrows), now, rf, warnings)
        fields["mini_record_id"] = new_id
        r_updates.append((row["record_id"], fields))
        if kind == "plan" and fval(row, "origin").lower() == "ai":
            report["pushed"]["plans"] += 1
        elif fval(row, "review_note") and fval(row, "origin").lower() == "ai":
            report["pushed"]["reviews"] += 1
        else:
            report["pushed"]["other"] += 1

    if m_updates:
        client.batch_update(TABLE_MEMBERS, m_updates)
    if r_updates:
        client.batch_update(TABLE_RECORDS, r_updates)
    report["pushed"]["errors"] = warnings
    report["errors"] = warnings
    if warnings:
        report["status"] = "partial"
    write_report(report)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return report


def name_map_from_rows(mrows):
    return {fval(r, "member_id"): fval(r, "name") for r in mrows}


def main():
    parser = argparse.ArgumentParser(description="WorkBuddy cloud <-> 飞书镜像表 同步桥")
    parser.add_argument("command", choices=["probe", "full", "pull", "push-draft", "push-ack",
                                            "fetch-cloud", "full-sync", "pull-cloud", "push-cloud", "dedupe"])
    parser.add_argument("--payload", default="", help="cloud_payload.json 路径")
    parser.add_argument("--ack", default="", help="push_ack.json 路径")
    args = parser.parse_args()

    try:
        if args.command == "fetch-cloud":
            cmd_fetch_cloud(args)
            return 0
        secret = load_secret()
        if not secret:
            msg = "FEISHU_APP_SECRET 未配置：请设环境变量或在 scripts/.env.local 写入 FEISHU_APP_SECRET=<secret>"
            log_error(args.command, msg)
            print(msg, file=sys.stderr)
            return 2
        client = FeishuClient(secret)
        client.get_token()
        if args.command == "probe":
            cmd_probe(client, args)
        elif args.command == "full":
            cmd_sync(client, args, full=True)
        elif args.command == "pull":
            cmd_sync(client, args, full=False)
        elif args.command == "push-draft":
            cmd_push_draft(client, args)
        elif args.command == "push-ack":
            cmd_push_ack(client, args)
        elif args.command == "full-sync":
            cmd_full_sync(client, args)
        elif args.command == "pull-cloud":
            cmd_pull_cloud(client, args)
        elif args.command == "push-cloud":
            cmd_push_cloud(client, args)
        elif args.command == "dedupe":
            cmd_dedupe(client, args)
        return 0
    except Exception as e:
        log_error(args.command, e)
        print("同步失败：%s" % e, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

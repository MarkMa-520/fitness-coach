#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""mirror_sync 离线演练：全量替换 snapshot、保留 AI 草稿、W3 冲突与图片保护。全部使用内存 mock。"""

import argparse
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mirror_sync as m

MEMBER_FIELDS = ["member_id", "name", "owner_id", "data", "coach_name", "status", "phone",
                 "bind_code", "feishu_open_id", "wx_openid", "wechat_id", "created_at",
                 "updated_at", "sync_state", "last_sync_at"]
RECORD_FIELDS = ["mini_record_id", "member_id", "kind", "status", "data", "created_at",
                 "updated_at", "owner_id", "origin", "sync_state", "member_name", "date",
                 "summary", "reviewed", "review_note", "plan_type", "title", "last_sync_at"]


class MockFeishu:
    def __init__(self, members=None, records=None):
        self.tables = {m.TABLE_MEMBERS: list(members or []),
                       m.TABLE_RECORDS: list(records or [])}
        self.deleted = []

    def fields(self, table_id):
        return {k: 1 for k in (MEMBER_FIELDS if table_id == m.TABLE_MEMBERS else RECORD_FIELDS)}

    def list_records(self, table_id):
        return self.tables[table_id]

    def batch_create(self, table_id, records):
        for i, fields in enumerate(records):
            self.tables[table_id].append({"record_id": "new_%s_%d" % (table_id, i), "fields": fields})

    def batch_update(self, table_id, records):
        by_id = {r["record_id"]: r for r in self.tables[table_id]}
        for rid, fields in records:
            by_id[rid]["fields"].update(fields)

    def batch_delete(self, table_id, record_ids):
        self.deleted.extend(record_ids)
        self.tables[table_id] = [r for r in self.tables[table_id] if r["record_id"] not in record_ids]


class MockCloud:
    def __init__(self, members=None, records=None):
        self.members = [dict(x) for x in (members or [])]
        self.records = [dict(x) for x in (records or [])]
        self.inserts = []
        self.updates = []

    def query(self, sql, mode="read", parameters=None):
        if sql.startswith("SELECT id, owner_id, data, created_at FROM members"):
            return self.members
        if sql.startswith("SELECT id, owner_id, kind, member_id, data, created_at FROM records"):
            return self.records
        if sql.startswith("SELECT member_id, owner_id FROM member_claims"):
            return []
        if sql.startswith("SELECT owner_id FROM profiles"):
            return [{"owner_id": "wx:coach"}]
        if sql.startswith("INSERT INTO members"):
            self.inserts.append(("members", parameters))
            self.members.append({"id": parameters[0], "owner_id": parameters[1],
                                 "data": json.loads(parameters[2]), "created_at": "2026-12-25T00:00:00Z"})
            return [{"id": parameters[0]}]
        if sql.startswith("UPDATE members"):
            self.updates.append(("members", parameters))
            for row in self.members:
                if row["id"] == parameters[1]:
                    row["data"] = json.loads(parameters[0])
            return [{"id": parameters[1]}]
        if sql.startswith("INSERT INTO records"):
            self.inserts.append(("records", parameters))
            rid = str(9000 + sum(1 for t, _ in self.inserts if t == "records"))
            self.records.append({"id": rid, "owner_id": parameters[0], "kind": parameters[1],
                                 "member_id": parameters[2], "data": json.loads(parameters[3]),
                                 "created_at": parameters[4]})
            return [{"id": rid}]
        if sql.startswith("UPDATE records"):
            self.updates.append(("records", parameters))
            for row in self.records:
                if str(row["id"]) == str(parameters[1]):
                    row["data"] = json.loads(parameters[0])
            return [{"id": parameters[1]}]
        return []


class MirrorSyncTest(unittest.TestCase):
    def setUp(self):
        self.orig_report = m.write_report
        self.orig_cloud = m.CloudClient
        self.orig_payload = m.PAYLOAD_PATH
        self.tmpdir = tempfile.TemporaryDirectory(prefix="mirror_sync_test_")
        m.PAYLOAD_PATH = Path(self.tmpdir.name) / "cloud_payload.json"
        m.write_report = lambda report: None
        self.reports = []

    def tearDown(self):
        m.write_report = self.orig_report
        m.CloudClient = self.orig_cloud
        m.PAYLOAD_PATH = self.orig_payload
        self.tmpdir.cleanup()

    def test_w1_full_replaces_snapshot_and_keeps_ai(self):
        members = [
            {"record_id": "ms1", "fields": {"member_id": "member-A", "sync_state": "snapshot", "origin": "snapshot", "name": "旧A"}},
            {"record_id": "ma1", "fields": {"member_id": "member-AI", "sync_state": "pending_push", "origin": "ai", "name": "AI会员",
                                             "data": json.dumps({"name": "AI会员", "bindCode": "ABCD1234"})}},
        ]
        records = [
            {"record_id": "rs1", "fields": {"mini_record_id": "1", "sync_state": "snapshot", "origin": "snapshot"}},
            {"record_id": "ra1", "fields": {"mini_record_id": "", "sync_state": "pending_push", "origin": "ai", "kind": "plan",
                                             "data": json.dumps({"name": "AI草稿", "status": "draft"})}},
        ]
        fake = MockFeishu(members, records)
        cloud = MockCloud(
            members=[{"id": "member-A", "owner_id": "wx:coach", "data": {"name": "马可", "bindCode": "SMQBS3N7"}, "created_at": "2026-12-01T00:00:00Z"}],
            records=[{"id": 10, "owner_id": "wx:coach", "kind": "diet", "member_id": "member-A",
                      "data": {"date": "2026-12-25", "meal": "午餐", "content": "鸡胸肉", "file": "data:image/png;base64,AAAA"},
                      "created_at": "2026-12-25T00:00:00Z"}],
        )
        m.CloudClient = lambda: cloud
        payload = {"members": cloud.members, "records": cloud.records, "member_claims": []}
        p = m.PAYLOAD_PATH
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        report = m.cmd_sync(fake, argparse.Namespace(payload=str(p)), full=True)

        self.assertEqual(report["status"], "ok")
        self.assertEqual(report["members"]["snapshot_deleted"], 1)
        self.assertEqual(report["records"]["snapshot_deleted"], 1)
        self.assertEqual(report["members"]["created"], 1)
        self.assertEqual(report["records"]["created"], 1)
        self.assertEqual(report["members"]["mirror"], 2)  # 1 cloud + 1 AI
        self.assertEqual(report["records"]["mirror"], 2)  # 1 cloud + 1 AI
        ai_m = [r for r in fake.tables[m.TABLE_MEMBERS] if r["record_id"] == "ma1"][0]
        self.assertEqual(ai_m["fields"]["sync_state"], "pending_push")
        ai_r = [r for r in fake.tables[m.TABLE_RECORDS] if r["record_id"] == "ra1"][0]
        self.assertEqual(ai_r["fields"]["sync_state"], "pending_push")
        cloud_r = [r for r in fake.tables[m.TABLE_RECORDS] if m.fval(r, "mini_record_id") == "10"][0]
        self.assertIn('"hasImage":true', cloud_r["fields"]["data"])
        self.assertNotIn("data:image", cloud_r["fields"]["data"])
        self.assertEqual(cloud_r["fields"]["origin"], "workbuddy")

    def test_w3_push_conflict_and_image_protection(self):
        cloud_member = {"id": "member-A", "owner_id": "wx:coach",
                        "data": {"name": "马可", "bindCode": "SMQBS3N7", "feishuOpenId": ""},
                        "created_at": "2026-12-01T00:00:00Z"}
        cloud_review = {"id": 20, "owner_id": "wx:coach", "kind": "diet", "member_id": "member-A",
                        "data": {"date": "2026-12-25", "content": "鸡胸肉",
                                 "photo": "data:image/png;base64,KEEP_ORIGINAL", "reviewed": False},
                        "created_at": "2026-12-25T00:00:00Z"}
        cloud_published = {"id": 21, "owner_id": "wx:coach", "kind": "diet", "member_id": "member-A",
                           "data": {"date": "2026-12-24", "content": "牛肉", "reviewed": True,
                                    "reviewNote": "教练确认的点评"},
                           "created_at": "2026-12-24T00:00:00Z"}
        cloud = MockCloud([cloud_member], [cloud_review, cloud_published])

        members = [
            {"record_id": "mm1", "fields": {"member_id": "member-A", "owner_id": "wx:coach", "sync_state": "pending_push",
                                             "origin": "ai", "updated_at": "2026-12-25T10:00:00+08:00",
                                             "data": json.dumps({"feishuOpenId": "ou_new", "wxOpenid": "oldwx"})}},
            {"record_id": "mm2", "fields": {"member_id": "member-NEW", "owner_id": "wx:coach", "sync_state": "pending_push",
                                             "origin": "ai", "updated_at": "2026-12-25T10:00:00+08:00",
                                             "data": json.dumps({"name": "测试新会员"})}},
        ]
        records = [
            {"record_id": "mr1", "fields": {"mini_record_id": "", "member_id": "member-A", "owner_id": "wx:coach",
                                             "kind": "plan", "origin": "ai", "sync_state": "pending_push",
                                             "created_at": "2026-12-25T09:00:00+08:00", "updated_at": "2026-12-25T10:00:00+08:00",
                                             "data": json.dumps({"name": "AI 阶段方案", "status": "draft", "planType": "phase"})}},
            {"record_id": "mr2", "fields": {"mini_record_id": "20", "member_id": "member-A", "owner_id": "wx:coach",
                                             "kind": "diet", "origin": "ai", "sync_state": "pending_push",
                                             "review_note": "AI 点评草稿", "updated_at": "2026-12-25T10:00:00+08:00",
                                             "data": json.dumps({"date": "2026-12-25", "content": "鸡胸肉",
                                                                 "photo": "[IMAGE_OMITTED]", "hasImage": True,
                                                                 "reviewNote": "AI 点评草稿", "reviewed": False})}},
            {"record_id": "mr3", "fields": {"mini_record_id": "21", "member_id": "member-A", "owner_id": "wx:coach",
                                             "kind": "diet", "origin": "ai", "sync_state": "pending_push",
                                             "review_note": "AI 旧点评", "updated_at": "2026-12-25T11:00:00+08:00",
                                             "data": json.dumps({"date": "2026-12-24", "content": "牛肉",
                                                                 "reviewNote": "AI 旧点评", "reviewed": False})}},
        ]
        fake = MockFeishu(members, records)
        m.CloudClient = lambda: cloud
        report = m.cmd_push_cloud(fake, argparse.Namespace())

        self.assertEqual(report["status"], "partial")  # 含云端已发布 warning
        self.assertEqual(report["pushed"]["members"], 2)
        self.assertEqual(report["pushed"]["plans"], 1)
        self.assertEqual(report["pushed"]["reviews"], 1)
        self.assertEqual(report["records"]["created"], 1)
        self.assertEqual(report["records"]["updated"], 1)
        # 云端已有会员仅合并 AI 身份字段
        self.assertEqual(cloud.members[0]["data"]["bindCode"], "SMQBS3N7")
        self.assertEqual(cloud.members[0]["data"]["feishuOpenId"], "ou_new")
        self.assertEqual(cloud.members[0]["data"]["name"], "马可")
        # 新会员生成 8 位绑定码
        new_m = [x for x in cloud.members if x["id"] == "member-NEW"][0]
        self.assertEqual(len(new_m["data"]["bindCode"]), 8)
        # AI 点评未覆盖云端原图，且 reviewed 保持 false
        self.assertEqual(cloud.records[0]["data"]["photo"], "data:image/png;base64,KEEP_ORIGINAL")
        self.assertEqual(cloud.records[0]["data"]["reviewNote"], "AI 点评草稿")
        self.assertFalse(cloud.records[0]["data"]["reviewed"])
        # 云端已 reviewed=true 的行未被旧镜像覆盖
        self.assertEqual(cloud.records[1]["data"]["reviewNote"], "教练确认的点评")
        # 镜像全部回写 synced，新记录回填 mini_record_id
        self.assertTrue(all(m.fval(r, "sync_state") == "synced" for r in fake.tables[m.TABLE_RECORDS]))
        self.assertTrue(all(m.fval(r, "sync_state") == "synced" for r in fake.tables[m.TABLE_MEMBERS]))
        self.assertEqual(m.fval(fake.tables[m.TABLE_RECORDS][0], "mini_record_id"), "9001")
        self.assertEqual(m.fval(fake.tables[m.TABLE_RECORDS][2], "origin"), "workbuddy")

    def test_pull_idempotent_with_int_cloud_id(self):
        """云端 records.id 是 int，镜像 mini_record_id 是文本；无变化时应零写入。"""
        data = {"date": "2026-12-25", "meal": "午餐", "content": "鸡胸肉", "reviewed": True}
        cloud_row = {"id": 10, "owner_id": "wx:coach", "kind": "diet", "member_id": "member-A",
                     "data": data, "created_at": "2026-12-25T00:00:00Z"}
        initial_rec = m.build_record_fields(
            {"id": 10, "owner_id": "wx:coach", "kind": "diet", "member_id": "member-A",
             "data": data, "created_at": "2026-12-25T00:00:00Z"},
            {"member-A": "马可"}, "2026-12-25T09:00:00+08:00", {}, [])
        fake = MockFeishu(
            members=[{"record_id": "m1", "fields": {"member_id": "member-A", "name": "马可",
                                                     "sync_state": "synced", "origin": "workbuddy",
                                                     "data": json.dumps({"name": "马可"}, ensure_ascii=False)}}],
            records=[{"record_id": "r1", "fields": initial_rec}],
        )
        p = m.PAYLOAD_PATH
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps({"members": [], "records": [cloud_row], "member_claims": []}, ensure_ascii=False),
                     encoding="utf-8")
        report = m.cmd_sync(fake, argparse.Namespace(payload=str(p)), full=False)
        self.assertEqual(report["records"]["created"], 0)
        self.assertEqual(report["records"]["updated"], 0)
        self.assertEqual(report["records"]["mirror"], 1)
        self.assertEqual(report["members"]["mirror"], 1)

    def test_feishu_real_response_shape(self):
        """真实飞书响应：token 在顶层、文本字段是 [{"text":...}] 数组。"""
        client = m.FeishuClient.__new__(m.FeishuClient)
        client.secret = "dummy"
        client.token = ""
        client.request = lambda method, path, body=None, retry=3: {
            "code": 0, "tenant_access_token": "t-real", "expire": 7200
        }
        self.assertEqual(client.get_token(), "t-real")
        self.assertEqual(client.token, "t-real")

        self.assertEqual(m.field_text([{"text": "snapshot", "type": "text"}]), "snapshot")
        self.assertEqual(m.field_text([{"text": "a"}, {"text": "b"}]), "ab")
        self.assertEqual(m.field_text({"name": "马可"}), "马可")
        row = {"record_id": "rx", "fields": {
            "sync_state": [{"text": "snapshot", "type": "text"}],
            "origin": [{"text": "snapshot", "type": "text"}],
            "member_id": [{"text": "member-A", "type": "text"}],
        }}
        self.assertEqual(m.fval(row, "sync_state"), "snapshot")
        self.assertTrue(m.is_snapshot(row))
        self.assertFalse(m.is_pending_push(row))
        pending = {"record_id": "ry", "fields": {
            "sync_state": [{"text": "pending_push", "type": "text"}],
            "origin": [{"text": "ai", "type": "text"}],
        }}
        self.assertTrue(m.is_pending_push(pending))
        self.assertTrue(m.is_ai_row(pending))
        self.assertFalse(m.is_snapshot(pending))

    def test_list_records_pagination_no_infinite_loop(self):
        """GET /records 分页；page_token 重复时必须停止，不能重复追加行。"""
        client = m.FeishuClient.__new__(m.FeishuClient)
        pages = [
            {"items": [{"record_id": "r1"}, {"record_id": "r2"}], "has_more": True, "page_token": "tok2"},
            {"items": [{"record_id": "r3"}], "has_more": True, "page_token": "tok2"},
        ]
        calls = []

        def fake_request(method, path, body=None, retry=3):
            calls.append((method, path))
            return pages[min(len(calls) - 1, len(pages) - 1)]

        client.request = fake_request
        rows = client.list_records(m.TABLE_RECORDS)
        self.assertEqual([r["record_id"] for r in rows], ["r1", "r2", "r3"])
        self.assertEqual(len(calls), 2)
        self.assertTrue(all(method == "GET" and "/records?" in path for method, path in calls))


if __name__ == "__main__":
    unittest.main(verbosity=2)

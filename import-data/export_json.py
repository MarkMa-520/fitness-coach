# -*- coding: utf-8 -*-
"""把 门店运营.xlsx 的 5 个工作表导出为 JSON（源文件只读，不修改）。"""
import json, os
from datetime import datetime, date
from openpyxl import load_workbook
from openpyxl.utils.datetime import from_excel

SRC = r"D:\新建文件夹\门店运营.xlsx"
OUT = r"C:\Users\Administrator\WeChatProjects\fitness-coach\import-data\raw"

SHEETS = [
    ("会员基础信息",  "members.json",    20, 14),
    ("体测记录(新)",  "bodyTests.json",  11, 31),
    ("日常训练计划",  "dailyPlans.json", 19, 319),
    ("饮食打卡",      "dietLogs.json",   10, 312),
    ("训练阶段方案",  "stagePlans.json",  9, 34),
]

KEEP_TIME_ALWAYS = set()


def has_time(fmt):
    f = (fmt or "").lower()
    return any(t in f for t in ("h", "s", "am/pm", "a/p"))


def has_date(fmt):
    f = (fmt or "").lower()
    return ("y" in f) or ("d" in f and "m" in f)


def cell_value(cell, header):
    v = cell.value
    if v is None:
        return None
    if isinstance(v, bool):
        return v
    if isinstance(v, (datetime, date)):
        if not isinstance(v, datetime):
            v = datetime(v.year, v.month, v.day)
        with_time = has_time(cell.number_format) or header in KEEP_TIME_ALWAYS
        return v.strftime("%Y-%m-%d %H:%M" if with_time else "%Y-%m-%d")
    if isinstance(v, (int, float)):
        nf = cell.number_format or ""
        if has_date(nf):
            dt = from_excel(v)
            with_time = has_time(nf) or header in KEEP_TIME_ALWAYS
            return dt.strftime("%Y-%m-%d %H:%M" if with_time else "%Y-%m-%d")
        return int(v) if isinstance(v, float) and v.is_integer() else v
    if isinstance(v, str):
        return v if v != "" else None
    return str(v)


wb = load_workbook(SRC, read_only=True, data_only=True)
for sheet_name, filename, ncols, expected in SHEETS:
    ws = wb[sheet_name]
    rows = [list(r) for r in ws.iter_rows(min_row=1, max_col=ncols, max_row=expected + 1)]
    assert len(rows) == expected + 1, f"{sheet_name}: 行数 {len(rows)-1} != {expected}"
    headers = [("" if c.value is None else str(c.value)) for c in rows[0]]
    assert len(set(headers)) == ncols, f"{sheet_name}: 表头重复 {headers}"
    records = []
    for row in rows[1:]:
        assert len(row) == ncols, f"{sheet_name}: 列数不足"
        records.append({headers[i]: cell_value(row[i], headers[i]) for i in range(ncols)})
    path = os.path.join(OUT, filename)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(records, f, ensure_ascii=False, indent=2)
    with open(path, "r", encoding="utf-8") as f:
        assert len(json.load(f)) == expected
    print(f"OK  {filename:16s} records={len(records):4d}  ->  {path}")

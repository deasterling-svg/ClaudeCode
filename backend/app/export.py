"""Excel export of (filtered) tasks."""
from __future__ import annotations

import io
from datetime import date

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from .classify.classifier import TRADE_BY_ID

HEADER_FILL = PatternFill("solid", fgColor="1F2937")
HEADER_FONT = Font(bold=True, color="FFFFFF")


def _label(trade_id: str | None) -> str:
    if not trade_id:
        return "Unclassified"
    t = TRADE_BY_ID.get(trade_id)
    return t["label"] if t else trade_id


def _d(v):
    if not v:
        return None
    return date.fromisoformat(v) if isinstance(v, str) else v


def build_workbook(tasks: list[dict], project_name: str = "", filter_summary: str = "") -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Tasks"
    cols = [("Activity ID", 14), ("Activity Name", 60), ("Primary Trade", 30), ("All Trades", 40),
            ("Activity Type", 20), ("Start", 12), ("Finish", 12), ("Duration (d)", 12),
            ("Status", 12), ("WBS Path", 60), ("Confidence", 11), ("Why", 50), ("Source", 10)]
    top = 1
    if project_name or filter_summary:
        ws.cell(1, 1, project_name or "Schedule").font = Font(bold=True, size=13)
        ws.cell(2, 1, filter_summary).font = Font(italic=True, color="555555")
        top = 4
    for i, (h, w) in enumerate(cols, 1):
        c = ws.cell(top, i, h)
        c.fill, c.font = HEADER_FILL, HEADER_FONT
        ws.column_dimensions[get_column_letter(i)].width = w
    for r, t in enumerate(tasks, top + 1):
        status = ("Complete" if t.get("finish_actual") else "In progress" if t.get("start_actual") else "Not started")
        row = [t.get("activity_id") or "", t.get("name"), _label(t.get("primary_trade")),
               ", ".join(_label(x) for x in t.get("trades") or []), t.get("activity_type") or "",
               _d(t.get("start")), _d(t.get("finish")), t.get("duration_days"), status,
               " > ".join(t.get("wbs_path") or []), t.get("confidence") or "", t.get("match_reason") or "",
               t.get("source_ref") or ""]
        for c, v in enumerate(row, 1):
            cell = ws.cell(r, c, v)
            if c in (6, 7) and v:
                cell.number_format = "mm/dd/yyyy"
    ws.freeze_panes = ws.cell(top + 1, 3)
    ws.auto_filter.ref = f"A{top}:{get_column_letter(len(cols))}{top + max(len(tasks), 1)}"

    # Summary by trade
    s = wb.create_sheet("By Trade")
    heads = ["Trade", "CSI", "Tasks", "Earliest Start", "Latest Finish", "Not Started", "In Progress", "Complete"]
    for i, h in enumerate(heads, 1):
        c = s.cell(1, i, h)
        c.fill, c.font = HEADER_FILL, HEADER_FONT
    agg: dict[str, dict] = {}
    for t in tasks:
        for tr in (t.get("trades") or [None]):
            a = agg.setdefault(tr or "", {"n": 0, "s": None, "f": None, "ns": 0, "ip": 0, "c": 0})
            a["n"] += 1
            sd, fd = _d(t.get("start")), _d(t.get("finish"))
            if sd and (a["s"] is None or sd < a["s"]):
                a["s"] = sd
            if fd and (a["f"] is None or fd > a["f"]):
                a["f"] = fd
            a["c" if t.get("finish_actual") else "ip" if t.get("start_actual") else "ns"] += 1
    for r, (tr, a) in enumerate(sorted(agg.items(), key=lambda kv: -kv[1]["n"]), 2):
        vals = [_label(tr or None), (TRADE_BY_ID.get(tr) or {}).get("csi", ""), a["n"], a["s"], a["f"],
                a["ns"], a["ip"], a["c"]]
        for c, v in enumerate(vals, 1):
            cell = s.cell(r, c, v)
            if c in (4, 5) and v:
                cell.number_format = "mm/dd/yyyy"
    for i, w in enumerate([42, 16, 8, 15, 15, 12, 12, 10], 1):
        s.column_dimensions[get_column_letter(i)].width = w
    s.freeze_panes = "A2"
    for row in ws.iter_rows(min_row=top + 1, max_col=2):
        row[1].alignment = Alignment(wrap_text=False)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()

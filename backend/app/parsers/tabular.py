"""Parse schedules exported to Excel (.xlsx/.xlsm) or CSV.

Header row is detected automatically (GC sheets often have title rows above it).
WBS structure comes from, in order of preference: an outline-level column, a
WBS column, a summary flag, or formatting (bold rows / indentation / leading
spaces in the name).
"""
from __future__ import annotations

import csv
import io
import re
from typing import Optional

from ..models import ParseError, ParseResult, Task
from .common import WbsStack, clean_name, coerce_date, parse_duration

SYNONYMS = {
    "id": [r"^(activity|task|act)\.? ?(id|#|no\.?|number|code)$", r"^id$", r"^unique ?id$", r"^task ?number$"],
    "name": [r"^(activity|task) ?name$", r"^name$", r"^description$", r"^(activity|task) description$",
             r"^activity$", r"^task$", r"^item$", r"^scope$"],
    "start": [r"^(early |planned |current |sched(uled)? )?start( date)?$", r"^begin$"],
    "finish": [r"^(early |planned |current |sched(uled)? )?(finish|end|completion)( date)?$"],
    "astart": [r"^actual start( date)?$"],
    "afinish": [r"^actual (finish|end)( date)?$"],
    "dur": [r"^(orig(inal)?\.? ?)?dur(ation)?\.?( \(d(ays)?\))?$", r"^od$", r"^planned duration$", r"^days$"],
    "pct": [r"^(%|percent|pct)\.? ?complete$", r"^% ?comp(lete)?\.?$", r"^progress$"],
    "wbs": [r"^wbs( name| path)?$", r"^phase$", r"^area$", r"^location$", r"^group$", r"^section$"],
    "outline": [r"^outline ?level$", r"^level$", r"^indent( level)?$"],
    "summary": [r"^summary$", r"^is ?summary$", r"^type$", r"^activity type$"],
}


def _kind(header: str) -> Optional[str]:
    h = re.sub(r"\s+", " ", str(header or "").strip().lower())
    if not h:
        return None
    for kind, pats in SYNONYMS.items():
        if any(re.match(p, h) for p in pats):
            return kind
    return None


def _find_header(rows: list[list]) -> tuple[int, dict[str, int]]:
    best = (-1, {}, 0)
    for r, row in enumerate(rows[:60]):
        cols: dict[str, int] = {}
        for c, v in enumerate(row):
            k = _kind(v)
            if k and k not in cols:
                cols[k] = c
        score = len(cols) + (3 if "name" in cols else 0) + (2 if ("start" in cols or "finish" in cols) else 0)
        if "name" in cols and score > best[2]:
            best = (r, cols, score)
    if best[0] < 0:
        raise ParseError("Couldn't find a header row with a task/activity name column.")
    return best[0], best[1]


def _rows_from_xlsx(data: bytes):
    import openpyxl
    wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True, read_only=False)
    # Pick the sheet that looks most like a schedule.
    best = None
    for ws in wb.worksheets:
        values = []
        for row in ws.iter_rows(max_row=min(ws.max_row, 60)):
            values.append([c.value for c in row])
        try:
            hr, cols = _find_header(values)
            score = len(cols)
        except ParseError:
            continue
        if best is None or score > best[0]:
            best = (score, ws)
    if best is None:
        raise ParseError("No worksheet looks like a schedule (no task/activity name column found).")
    ws = best[1]
    rows, fmt = [], []
    for row in ws.iter_rows():
        rows.append([c.value for c in row])
        fmt.append([(bool(c.font and c.font.b), int(c.alignment.indent or 0) if c.alignment else 0) for c in row])
    return rows, fmt, ws.title


def _rows_from_csv(data: bytes):
    text = data.decode("utf-8-sig", errors="replace")
    try:
        dialect = csv.Sniffer().sniff(text[:5000], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    rows = [r for r in csv.reader(io.StringIO(text), dialect)]
    return rows, None, ""


def _truthy(v) -> bool:
    return str(v).strip().lower() in ("yes", "y", "true", "1", "summary", "wbs", "wbs summary")


def parse_tabular(data: bytes, filename: str) -> ParseResult:
    ext = filename.lower().rsplit(".", 1)[-1] if "." in filename else ""
    if ext in ("xlsx", "xlsm"):
        rows, fmt, sheet = _rows_from_xlsx(data)
        fmt_name = "excel"
    elif ext in ("csv", "txt", "tsv"):
        rows, fmt, sheet = _rows_from_csv(data)
        fmt_name = "csv"
    else:
        raise ParseError(f"Unsupported spreadsheet type: .{ext}")

    hr, cols = _find_header(rows)
    ci = cols.get
    tasks: list[Task] = []
    wbs = WbsStack()
    outline_parents: dict[int, str] = {}

    def cell(row, key):
        i = ci(key)
        return row[i] if i is not None and i < len(row) else None

    for r in range(hr + 1, len(rows)):
        row = rows[r]
        raw_name = cell(row, "name")
        if raw_name is None or str(raw_name).strip() == "":
            continue
        raw_name = str(raw_name)
        name = clean_name(raw_name)
        start = coerce_date(cell(row, "start")) or coerce_date(cell(row, "astart"))
        finish = coerce_date(cell(row, "finish")) or coerce_date(cell(row, "afinish"))
        dur = parse_duration(cell(row, "dur"))
        act_id = str(cell(row, "id") or "").strip()
        if act_id.endswith(".0"):
            act_id = act_id[:-2]

        name_fmt = fmt[r][ci("name")] if fmt and ci("name") is not None and ci("name") < len(fmt[r]) else (False, 0)
        bold, indent = name_fmt
        leading = len(raw_name) - len(raw_name.lstrip(" "))
        level = None
        if ci("outline") is not None:
            try:
                level = int(float(cell(row, "outline")))
            except (TypeError, ValueError):
                level = None

        is_summary = False
        if ci("summary") is not None and _truthy(cell(row, "summary")):
            is_summary = True
        elif bold and ci("summary") is None:
            is_summary = True
        elif start is None and finish is None and dur is None:
            is_summary = True

        indent_key = float(level if level is not None else indent * 4 + leading)

        if is_summary:
            wbs.push(indent_key, name, 0.1)
            continue
        wbs.pop_to(indent_key, 0.1) if (level is not None or indent or leading) else None

        path = wbs.path
        if ci("wbs") is not None and cell(row, "wbs"):
            extra = [p.strip() for p in re.split(r"\s*(?:>|/|\\|\|)\s*", str(cell(row, "wbs"))) if p.strip()]
            path = path + [p for p in extra if p not in path]

        pct = cell(row, "pct")
        try:
            pct = float(str(pct).strip("% ")) if pct not in (None, "") else None
            if pct is not None and pct <= 1 and "%" not in str(cell(row, "pct")):
                pct *= 100
        except ValueError:
            pct = None

        tasks.append(Task(
            uid=len(tasks) + 1, name=name, activity_id=act_id, wbs_path=path, duration_days=dur,
            start=start[0] if start else None, finish=finish[0] if finish else None,
            start_actual=bool(start and start[1]) or coerce_date(cell(row, "astart")) is not None,
            finish_actual=bool(finish and finish[1]) or coerce_date(cell(row, "afinish")) is not None,
            milestone=(dur == 0) or (start is None) != (finish is None),
            percent_complete=pct, source_ref=f"row {r + 1}"))

    if not tasks:
        raise ParseError("Found a header row but no task rows under it.")
    title = next((str(c).strip() for row in rows[:hr] for c in row if c not in (None, "")), "")
    return ParseResult(tasks=tasks, source_format=fmt_name, project_name=title or sheet, warnings=[])

"""Parse schedule PDFs printed from Primavera P6, MS Project, Procore-style
web schedulers and similar tools.

Strategy (per page):
  1. Find the column-header row ("Activity Name" / "Task Name" ...) and label
     each header column (id, name, duration, start, finish, ...).
  2. Find where the Gantt timescale starts and ignore everything right of it
     (Gantt bars repeat the activity names as labels).
  3. Split text into cells, assign each cell to a header column by position.
  4. Build rows around "anchor" lines (lines holding dates / ids / durations);
     wrapped name lines attach to the nearest anchor.
  5. Classify each row as activity or WBS band (bold text or colored fill);
     WBS indentation builds the path that activities inherit.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from statistics import median
from typing import Optional

import pymupdf

from ..models import ParseError, ParseResult, Task
from .common import (WbsStack, clean_name, looks_like_activity_id, parse_date,
                     parse_duration)

_NAME_LABEL = re.compile(r"^(activity|task)\s*name$|^(activity\s*|task\s*)?description$|^name$", re.I)
_TIMESCALE = re.compile(
    r"^((19|20)\d{2}|q[1-4]|qtr\s*\d.*|quarter\s*\d.*|h[12]|half\s*\d.*|"
    r"(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*(\s+'?\d{2,4})?|"
    r"[jfmasondtw]|w\d+|wk\s*\d+|week\s*\d+|[\d\s]+|\d{1,2}\s*-\s*\d{1,2})$", re.I)
_FOOTER = re.compile(
    r"^page:?\s*\d+\s*of|run date|data date|remaining level of effort|actual level of effort|"
    r"critical remaining|^actual work|^remaining work|distribution date|^legend|print date|"
    r"^revision (number|comments|date)|^exported on|^data updated|^©",
    re.I)

_DATE_KINDS = ("start", "finish", "astart", "afinish")


@dataclass
class Span:
    x0: float
    y0: float
    x1: float
    y1: float
    text: str
    bold: bool
    col: int = -1

    @property
    def cx(self):
        return (self.x0 + self.x1) / 2

    @property
    def cy(self):
        return (self.y0 + self.y1) / 2

    @property
    def h(self):
        return self.y1 - self.y0


@dataclass
class Column:
    kind: str  # line | id | name | dur | rdur | start | finish | astart | afinish | float | pct | other
    x0: float
    x1: float
    lo: float = 0.0   # assignment range (computed)
    hi: float = 0.0


def _label_kind(text: str) -> str:
    t = re.sub(r"\s+", " ", text.lower()).strip()
    if t in ("line", "#", "row", "line #", "no.", "no"):
        return "line"
    if re.match(r"^(activity|task)\s*(id|number|no\.?|#)$|^id$|^act\.?\s*id$|^code$|^activity code$", t):
        return "id"
    if _NAME_LABEL.match(t):
        return "name"
    if "float" in t or "slack" in t:
        return "float"
    if "%" in t or "percent" in t or "complete" in t:
        return "pct"
    if "pred" in t or "succ" in t or "resource" in t or "calendar" in t or "notes" in t:
        return "other"
    if "baseline" in t or t.startswith("bl ") or "variance" in t:
        return "other"
    if ("rem" in t or "remaining" in t) and "dur" in t:
        return "rdur"
    if "actual" in t and "start" in t:
        return "astart"
    if "actual" in t and "finish" in t:
        return "afinish"
    if "start" in t:
        return "start"
    if "finish" in t or t in ("end", "end date"):
        return "finish"
    if "dur" in t or t in ("od", "o.d.", "orig", "original"):
        return "dur"
    return "other"


def _page_spans(page) -> list[Span]:
    """Text spans split into cells at large horizontal gaps; faux-bold detected."""
    out: list[Span] = []
    index: dict[tuple, Span] = {}
    raw = page.get_text("rawdict", flags=pymupdf.TEXT_PRESERVE_WHITESPACE)
    for block in raw["blocks"]:
        for line in block.get("lines", []):
            for s in line["spans"]:
                chars = s["chars"]
                if not chars:
                    continue
                bold = bool(s["flags"] & 16) or any(k in s["font"].lower() for k in ("bold", "black", "heavy"))
                gap_limit = max(3.0, s["size"] * 0.9)
                pieces: list[list[dict]] = [[]]
                last_x1 = None
                saw_space = False
                for ch in chars:
                    if ch["c"].isspace():
                        saw_space = True
                        continue
                    if last_x1 is not None and ch["bbox"][0] - last_x1 > gap_limit:
                        pieces.append([])
                    elif saw_space and pieces[-1]:
                        ch = dict(ch, space_before=True)
                    saw_space = False
                    pieces[-1].append(ch)
                    last_x1 = ch["bbox"][2]
                for p in pieces:
                    if not p:
                        continue
                    # rebuild text keeping single spaces between words
                    text, prev = "", None
                    for ch in p:
                        if prev is not None and (ch.get("space_before") or ch["bbox"][0] - prev > s["size"] * 0.22):
                            text += " "
                        text += ch["c"]
                        prev = ch["bbox"][2]
                    x0 = p[0]["bbox"][0]
                    x1 = p[-1]["bbox"][2]
                    y0, y1 = s["bbox"][1], s["bbox"][3]
                    key = (text, round(x0), round(y0))
                    near = (index.get(key) or index.get((text, round(x0) + 1, round(y0)))
                            or index.get((text, round(x0) - 1, round(y0))))
                    if near is not None:
                        near.bold = True  # same text drawn twice with offset = faux bold
                        continue
                    sp = Span(x0, y0, x1, y1, text, bold)
                    index[key] = sp
                    out.append(sp)
    return out


@dataclass
class Layout:
    columns: list[Column]
    gantt_x: float
    data_top: float
    data_bottom: float
    has_id_col: bool
    name_x: float


def _find_layout(spans: list[Span], page_w: float, page_h: float,
                 prev: Optional[Layout]) -> Optional[Layout]:
    name_labels = [s for s in spans if _NAME_LABEL.match(s.text)]
    if not name_labels:
        for a in spans:
            if a.text.lower() in ("activity", "task"):
                for b in spans:
                    if b.text.lower() == "name" and -2 < b.x0 - a.x1 < 8 and abs(a.cy - b.cy) < 3:
                        name_labels.append(Span(a.x0, a.y0, b.x1, b.y1, a.text + " Name", a.bold))
    if not name_labels:
        if prev is None:
            return None
        # Header not repeated: reuse previous geometry but re-detect footer.
        footer = [s.y0 for s in spans if s.y0 > page_h * 0.5 and _FOOTER.search(s.text)]
        return Layout(prev.columns, prev.gantt_x, min(prev.data_top, 20), min(footer) - 1 if footer else page_h,
                      prev.has_id_col, prev.name_x)
    label = min(name_labels, key=lambda s: s.y0)
    lh = label.h
    band_top, band_bot = label.y0 - 1.2 * lh, label.y1 + 2.2 * lh
    # never let the header band swallow the first data row
    first_data = [s.y0 for s in spans if s.y0 > label.y1 - 0.2 * lh and parse_date(s.text)]
    if first_data:
        band_bot = min(band_bot, min(first_data) - 0.1)
    header = [s for s in spans if band_top <= s.cy <= band_bot and not _FOOTER.search(s.text)
              and not re.match(r"^(layout|filter|page)\b", s.text, re.I)]

    # Find gantt start: timescale-like tokens right of the name label, near header band.
    ts = [s for s in header if s.x0 > label.x1 + 3 * lh and _TIMESCALE.match(s.text)
          and not _label_kind(s.text) in _DATE_KINDS]
    # Must be part of a run of timescale tokens (avoid matching a stray "%" column etc.)
    gantt_x = None
    if len(ts) >= 3:
        xs = sorted(s.x0 for s in ts)
        gantt_x = xs[0]
        # discard isolated leading tokens (e.g. a "#" column) – need neighbours within 120pt
        for i, x in enumerate(xs[:-2]):
            if xs[i + 2] - x < 20 * lh:
                gantt_x = x
                break
    if gantt_x is None:
        gantt_x = prev.gantt_x if prev else page_w

    left = [s for s in header if s.x1 <= gantt_x + 2 and not _TIMESCALE.match(s.text) or
            (s.x1 <= gantt_x + 2 and _label_kind(s.text) != "other")]
    # Stack multi-line labels ("Orig" over "Dur") that overlap horizontally.
    groups: list[list[Span]] = []
    for s in sorted(left, key=lambda s: (s.x0, s.y0)):
        for g in groups:
            gx0, gx1 = min(t.x0 for t in g), max(t.x1 for t in g)
            if min(gx1, s.x1) - max(gx0, s.x0) > 1 and min(abs(t.cy - s.cy) for t in g) < 2.2 * lh:
                g.append(s)
                break
        else:
            groups.append([s])
    cols: list[Column] = []
    for g in groups:
        g.sort(key=lambda s: s.y0)
        text = " ".join(s.text for s in g)
        cols.append(Column(_label_kind(text), min(s.x0 for s in g), max(s.x1 for s in g)))
    cols.sort(key=lambda c: c.x0)
    if not any(c.kind == "name" for c in cols):
        return prev
    for i, c in enumerate(cols):
        c.lo = -1e9 if i == 0 else (cols[i - 1].x1 + c.x0) / 2
        c.hi = gantt_x if i == len(cols) - 1 else (c.x1 + cols[i + 1].x0) / 2

    data_top = max(s.y1 for s in header if s.x1 <= gantt_x + 2) + 0.5
    ts_bottom = max((s.y1 for s in ts), default=0)
    if ts_bottom > data_top and ts_bottom - data_top < 3 * lh:
        data_top = ts_bottom + 0.5
    footer = [s.y0 for s in spans if s.y0 > data_top and _FOOTER.search(s.text)]
    data_bottom = min(footer) - 1 if footer else page_h

    name_col = next(c for c in cols if c.kind == "name")
    return Layout(columns=cols, gantt_x=gantt_x, data_top=data_top, data_bottom=data_bottom,
                  has_id_col=any(c.kind == "id" for c in cols), name_x=name_col.lo)


def _assign_col(s: Span, cols: list[Column]) -> int:
    # Free text is left-aligned and may overflow into the next column: use its
    # left edge. Numbers/dates may be centered or right-aligned: use the center.
    numeric = parse_date(s.text) is not None or parse_duration(s.text) is not None or s.text in ("A", "*")
    x = s.cx if numeric else s.x0 + 1
    for i, c in enumerate(cols):
        if c.lo <= x < c.hi:
            return i
    return len(cols) - 1


def _is_id_cell(s: Span, id_col: Optional[Column]) -> bool:
    """Text sitting wholly inside the ID column that looks like a code (may hold spaces: 'FRAG - A1465')."""
    if looks_like_activity_id(s.text):
        return True
    if id_col is None or s.x1 > id_col.hi + 2:
        return False
    words = s.text.split()
    return (len(s.text) <= 30 and len(words) <= 4 and any(c.isdigit() for c in s.text)
            and all(re.match(r"^[\w\-/.:#]+$", w) for w in words))


def _lines(spans: list[Span]) -> list[list[Span]]:
    """Group spans into visual text lines."""
    if not spans:
        return []
    tol = max(1.0, median(s.h for s in spans) * 0.4)
    spans = sorted(spans, key=lambda s: s.cy)
    lines: list[list[Span]] = [[spans[0]]]
    for s in spans[1:]:
        ref = sum(t.cy for t in lines[-1]) / len(lines[-1])
        if abs(s.cy - ref) <= tol:
            lines[-1].append(s)
        else:
            lines.append([s])
    return [sorted(l, key=lambda s: s.x0) for l in lines]


@dataclass
class Row:
    spans: list[Span] = field(default_factory=list)
    cy: float = 0.0


class _FillCache:
    def __init__(self, page, layout: Layout):
        self.page, self.layout, self._fills = page, layout, None

    def at(self, x: float, y: float):
        if self._fills is None:
            self._fills = []
            for d in self.page.get_cdrawings():
                fill = d.get("fill")
                if not fill:
                    continue
                x0, y0, x1, y1 = d["rect"]
                if y1 - y0 > 40 or y1 - y0 < 3 or x1 - x0 < 20 or x0 > self.layout.gantt_x:
                    continue
                if all(c > 0.97 for c in fill[:3]):
                    self._fills.append((x0, y0, x1, y1, None))  # white cell
                else:
                    self._fills.append((x0, y0, x1, y1, tuple(round(c, 2) for c in fill[:3])))
        hit = None
        for x0, y0, x1, y1, col in self._fills:  # later drawings paint over earlier ones
            if x0 - 1 <= x <= x1 + 1 and y0 - 1 <= y <= y1 + 1:
                hit = col
        return hit


def _build_rows(body: list[Span], layout: Layout) -> list[Row]:
    cols = layout.columns
    lines = _lines(body)
    if not lines:
        return []
    line_h = median(s.h for s in body)

    def is_anchor(line: list[Span]) -> bool:
        for s in line:
            k = cols[s.col].kind
            if k in _DATE_KINDS and parse_date(s.text):
                return True
            if k in ("dur", "rdur") and parse_duration(s.text) is not None:
                return True
            if k == "id" and looks_like_activity_id(s.text):
                return True
        return False

    anchors = [i for i, l in enumerate(lines) if is_anchor(l)]
    rows: dict[int, Row] = {i: Row(list(lines[i]), sum(s.cy for s in lines[i]) / len(lines[i])) for i in anchors}
    loose: list[Row] = []
    for i, l in enumerate(lines):
        if i in rows:
            continue
        cy = sum(s.cy for s in l) / len(l)
        best, best_d = None, None
        for a in anchors:
            d = abs(rows[a].cy - cy)
            if best_d is None or d < best_d:
                best, best_d = a, d
        if best is not None and best_d <= 1.35 * line_h + 0.5:
            rows[best].spans.extend(l)
        else:
            loose.append(Row(list(l), cy))
    out = list(rows.values()) + loose
    out.sort(key=lambda r: r.cy)
    return out


def parse_pdf(data: bytes, filename: str = "") -> ParseResult:
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as e:  # noqa: BLE001
        raise ParseError(f"Could not open PDF: {e}") from e
    pymupdf.TOOLS.mupdf_display_errors(False)

    tasks: list[Task] = []
    warnings: list[str] = []
    wbs = WbsStack()
    layout: Optional[Layout] = None
    pages_without_layout = 0
    project_name = ""

    for pno, page in enumerate(doc):
        spans = _page_spans(page)
        layout = _find_layout(spans, page.rect.width, page.rect.height, layout)
        if layout is None:
            pages_without_layout += 1
            continue
        cols = layout.columns
        body = [s for s in spans
                if layout.data_top <= s.cy <= layout.data_bottom and s.x0 < layout.gantt_x - 1]
        for s in body:
            s.col = _assign_col(s, cols)
        fills = _FillCache(page, layout)

        for row in _build_rows(body, layout):
            spans_sorted = sorted(row.spans, key=lambda s: (round(s.cy), s.x0))
            act_id = ""
            name_parts: list[Span] = []
            dates: dict[str, tuple] = {}
            actual_flag: set[str] = set()
            dur = rdur = None
            id_col = next((c for c in cols if c.kind == "id"), None)
            for s in spans_sorted:
                k = cols[s.col].kind
                if k == "id" and not act_id and _is_id_cell(s, id_col):
                    act_id = s.text
                elif k in ("id", "name"):
                    name_parts.append(s)
                elif k in _DATE_KINDS:
                    if s.text in ("A", "*"):
                        if s.text == "A":
                            actual_flag.add(k)
                        continue
                    p = parse_date(s.text)
                    if p and k not in dates:
                        dates[k] = p
                elif k == "dur" and dur is None:
                    dur = parse_duration(s.text)
                elif k == "rdur" and rdur is None:
                    rdur = parse_duration(s.text)
            # No ID column on this page, but the first cell is an isolated code ("A17550  Detail ...")
            if (not act_id and len(name_parts) > 1 and looks_like_activity_id(name_parts[0].text)
                    and name_parts[1].x0 - name_parts[0].x1 > 1.5 * name_parts[0].h
                    and abs(name_parts[1].cy - name_parts[0].cy) < 0.5 * name_parts[0].h):
                act_id = name_parts.pop(0).text
            if not name_parts and act_id:
                id_span = next(s for s in spans_sorted if s.text == act_id)
                band = id_span.bold or fills.at(id_span.x0 + 2, row.cy) is not None
                if band or not (dates or dur is not None):
                    # a short WBS band label living entirely in the ID column ("L9-A", "Level 4")
                    name_parts = [id_span]
                    act_id = ""
            name = clean_name(" ".join(s.text for s in name_parts))
            if not name:
                if not act_id:
                    continue
                name = "(unnamed activity)"
                name_parts = [s for s in spans_sorted if s.text == act_id][:1]
            if dur is None:
                dur = rdur

            # indentation = left edge of the top line (wrapped lines may be outdented)
            top_cy = min(s.cy for s in name_parts)
            first = min((s for s in name_parts if s.cy - top_cy < 0.5 * s.h), key=lambda s: s.x0)
            is_bold = all(s.bold for s in name_parts)
            starts_in_id_col = (layout.has_id_col and not act_id and id_col is not None
                                and first.x0 < id_col.hi - 2)
            has_dates = bool(dates)

            if is_bold or starts_in_id_col:
                kind = "wbs"
            elif not act_id and fills.at(first.x0 + 2, row.cy) is not None:
                kind = "wbs"
            elif has_dates or dur is not None or act_id:
                kind = "task"
            else:
                kind = "wbs"

            tol = 0.2 * median(sp.h for sp in name_parts)
            if kind == "wbs":
                wbs.push(first.x0, name, tol)
                if not project_name:
                    project_name = name
                continue

            # Outline-style schedules: a task shallower than open groups closes them.
            if cols[first.col].kind == "name":
                wbs.pop_to(first.x0, tol)
            start = dates.get("start") or dates.get("astart")
            finish = dates.get("finish") or dates.get("afinish")
            s_act = bool(start and (start[1] or "start" in actual_flag)) or "astart" in dates
            f_act = bool(finish and (finish[1] or "finish" in actual_flag)) or "afinish" in dates
            tasks.append(Task(
                uid=len(tasks) + 1, name=name, activity_id=act_id, wbs_path=wbs.path,
                duration_days=dur,
                start=start[0] if start else None, finish=finish[0] if finish else None,
                start_actual=s_act, finish_actual=f_act,
                milestone=(dur == 0) or (start is None) != (finish is None),
                source_ref=f"p{pno + 1}"))

    if not tasks:
        raise ParseError("No schedule table found in this PDF. It may be scanned or use an "
                         "unsupported layout.")
    if pages_without_layout:
        warnings.append(f"{pages_without_layout} page(s) had no recognizable schedule table.")
    return ParseResult(tasks=tasks, source_format="pdf", project_name=project_name,
                       warnings=warnings, pages=len(doc))

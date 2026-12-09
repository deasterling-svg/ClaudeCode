"""Shared parsing helpers: dates, durations, activity ids, WBS stack."""
from __future__ import annotations

import re
from datetime import date, datetime
from typing import Optional

MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}
MONTHS["sept"] = 9

_DAY_NAMES = r"(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\.?,?\s+"
# 20-May-25, 20-May-2025, 20 May 25, with optional trailing A (actual) or * (constraint)
_RE_DMY = re.compile(r"^(\d{1,2})[-\s/]([A-Za-z]{3,4})[-\s/](\d{2}|\d{4})\s*(A|\*)?\s*\*?$", re.I)
# 5/12/26, Mon 5/12/26, 05/12/2026
_RE_MDY = re.compile(r"^(?:" + _DAY_NAMES + r")?(\d{1,2})/(\d{1,2})/(\d{2}|\d{4})\s*(A|\*)?$", re.I)
# 2026-05-12
_RE_ISO = re.compile(r"^(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?\s*(A|\*)?$")
# May 12, 2026 / Mon May 12, '26
_RE_MON_D_Y = re.compile(r"^(?:" + _DAY_NAMES + r")?([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+'?(\d{2}|\d{4})\s*(A|\*)?$", re.I)


def _year(y: str) -> int:
    n = int(y)
    return n + 2000 if n < 100 else n


def parse_date(text: str) -> Optional[tuple[date, bool]]:
    """Parse a schedule date string. Returns (date, is_actual) or None."""
    if not text:
        return None
    t = text.strip()
    if not t or len(t) > 24:
        return None
    try:
        m = _RE_DMY.match(t)
        if m:
            mon = MONTHS.get(m.group(2).lower()[:4]) or MONTHS.get(m.group(2).lower()[:3])
            if mon:
                return date(_year(m.group(3)), mon, int(m.group(1))), (m.group(4) or "").upper() == "A"
        m = _RE_MDY.match(t)
        if m:
            return date(_year(m.group(3)), int(m.group(1)), int(m.group(2))), (m.group(4) or "").upper() == "A"
        m = _RE_ISO.match(t)
        if m:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3))), (m.group(4) or "").upper() == "A"
        m = _RE_MON_D_Y.match(t)
        if m:
            mon = MONTHS.get(m.group(1).lower()[:3])
            if mon:
                return date(_year(m.group(3)), mon, int(m.group(2))), (m.group(4) or "").upper() == "A"
    except ValueError:
        return None
    return None


def looks_like_date(text: str) -> bool:
    return parse_date(text) is not None


def coerce_date(value) -> Optional[tuple[date, bool]]:
    """Dates from spreadsheets may already be datetime objects."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date(), False
    if isinstance(value, date):
        return value, False
    return parse_date(str(value))


_RE_DUR = re.compile(
    r"^(-?\d+(?:\.\d+)?)\s*(d|day|days|dy|dys|ed|edays|w|wk|wks|week|weeks|mo|mon|mons|month|months|h|hr|hrs|hour|hours)?\??$",
    re.I)
_UNIT_DAYS = {"w": 5, "wk": 5, "wks": 5, "week": 5, "weeks": 5,
              "mo": 20, "mon": 20, "mons": 20, "month": 20, "months": 20,
              "h": 1 / 8, "hr": 1 / 8, "hrs": 1 / 8, "hour": 1 / 8, "hours": 1 / 8}


def parse_duration(text) -> Optional[float]:
    if text is None:
        return None
    if isinstance(text, (int, float)):
        return float(text)
    m = _RE_DUR.match(str(text).strip())
    if not m:
        return None
    n = float(m.group(1))
    unit = (m.group(2) or "d").lower()
    return round(n * _UNIT_DAYS.get(unit, 1), 2)


_RE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9\-/._:#]*$")


def looks_like_activity_id(text: str) -> bool:
    t = text.strip()
    return (0 < len(t) <= 30 and " " not in t and bool(_RE_ID.match(t))
            and any(c.isdigit() for c in t))


def clean_name(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


class WbsStack:
    """Tracks the current WBS path using indentation (or explicit levels)."""

    def __init__(self):
        self._stack: list[tuple[float, str]] = []

    def push(self, indent: float, name: str, tol: float = 0.5):
        self.pop_to(indent, tol)
        self._stack.append((indent, name))

    def pop_to(self, indent: float, tol: float = 0.5):
        """Close every group indented at or deeper than `indent`."""
        while self._stack and self._stack[-1][0] >= indent - tol:
            self._stack.pop()

    @property
    def path(self) -> list[str]:
        return [n for _, n in self._stack]

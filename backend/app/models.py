"""Common task model every parser produces, regardless of source format."""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from datetime import date
from typing import Optional


@dataclass
class Task:
    uid: int
    name: str
    activity_id: str = ""
    wbs_path: list[str] = field(default_factory=list)
    duration_days: Optional[float] = None
    start: Optional[date] = None
    finish: Optional[date] = None
    start_actual: bool = False
    finish_actual: bool = False
    milestone: bool = False
    percent_complete: Optional[float] = None
    source_ref: str = ""  # e.g. "p12" for PDFs, "row 40" for sheets

    # filled in by the classifier
    trades: list[str] = field(default_factory=list)       # all matching trade ids
    primary_trade: Optional[str] = None
    confidence: str = "none"                              # high | medium | low | none
    match_reason: str = ""
    activity_type: str = "Other"

    def to_json(self) -> dict:
        d = asdict(self)
        d["start"] = self.start.isoformat() if self.start else None
        d["finish"] = self.finish.isoformat() if self.finish else None
        return d


@dataclass
class ParseResult:
    tasks: list[Task]
    source_format: str
    project_name: str = ""
    warnings: list[str] = field(default_factory=list)
    pages: Optional[int] = None


class ParseError(Exception):
    """Raised when a file cannot be interpreted as a schedule."""

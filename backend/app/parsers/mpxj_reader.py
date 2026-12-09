"""Native scheduling files via MPXJ (Java): MS Project .mpp/.mpx/.xml (MSPDI),
Primavera P6 .xer / PMXML, Asta .pp, Phoenix, GanttProject, and more.

The JVM starts once per process on first use (~1s) and stays warm.
"""
from __future__ import annotations

import os
import tempfile
import threading
from datetime import date

from ..models import ParseError, ParseResult, Task

_lock = threading.Lock()
_started = False


def _ensure_jvm():
    global _started
    if _started:
        return
    with _lock:
        if _started:
            return
        import jpype
        import mpxj  # noqa: F401  (adds MPXJ jars to the classpath)
        if not jpype.isJVMStarted():
            jpype.startJVM("-Xmx1g", convertStrings=True)
        _started = True


def _to_date(ldt) -> date | None:
    if ldt is None:
        return None
    return date(ldt.getYear(), ldt.getMonthValue(), ldt.getDayOfMonth())


def _first_date(t, which: str):
    """Current start/finish, falling back to actual, early, remaining-early, then planned dates."""
    for getter in (which, f"Actual{which}", f"Early{which}", f"RemainingEarly{which}", f"Planned{which}",
                   f"Baseline{which}"):
        fn = getattr(t, f"get{getter}", None)
        if fn is not None:
            v = fn()
            if v is not None:
                return _to_date(v)
    return None


def parse_with_mpxj(data: bytes, filename: str) -> ParseResult:
    _ensure_jvm()
    import jpype
    from org.mpxj import TimeUnit  # type: ignore
    from org.mpxj.reader import UniversalProjectReader  # type: ignore

    suffix = os.path.splitext(filename)[1] or ".bin"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(data)
        tmp_path = tmp.name
    try:
        try:
            project = UniversalProjectReader().read(tmp_path)
        except jpype.JException as e:
            raise ParseError(f"Could not read scheduling file: {e.message()}") from e
        if project is None:
            raise ParseError("Unrecognized scheduling file format.")
        props = project.getProjectProperties()
        project_name = str(props.getProjectTitle() or props.getName() or "")
        fmt = str(props.getFileType() or suffix.strip(".")).lower()

        tasks: list[Task] = []
        for t in project.getTasks():
            if t.getUniqueID() is not None and int(t.getUniqueID()) == 0 and t.getParentTask() is None and t.getSummary():
                continue  # MS Project's hidden project summary row
            name = str(t.getName() or "").strip()
            if not name or t.getSummary() or t.getNull():
                continue
            # WBS path from summary ancestors
            wbs_path, p = [], t.getParentTask()
            while p is not None:
                if not (p.getUniqueID() is not None and int(p.getUniqueID()) == 0 and p.getParentTask() is None):
                    wbs_path.append(str(p.getName() or ""))
                p = p.getParentTask()
            wbs_path.reverse()
            if wbs_path and project_name and wbs_path[0] == project_name:
                wbs_path = wbs_path[1:]
            dur = None
            d = t.getDuration() or t.getPlannedDuration() or t.getRemainingDuration()
            if d is not None:
                try:
                    dur = round(float(d.convertUnits(TimeUnit.DAYS, props).getDuration()), 2)
                except Exception:  # noqa: BLE001
                    dur = float(d.getDuration())
            act_id = t.getActivityID() or (str(t.getID()) if t.getID() is not None else "")
            pct = t.getPercentageComplete()
            tasks.append(Task(
                uid=len(tasks) + 1, name=name, activity_id=str(act_id or ""), wbs_path=wbs_path,
                duration_days=dur, start=_first_date(t, "Start"), finish=_first_date(t, "Finish"),
                start_actual=t.getActualStart() is not None, finish_actual=t.getActualFinish() is not None,
                milestone=bool(t.getMilestone()),
                percent_complete=float(pct) if pct is not None else None,
                source_ref=f"uid {t.getUniqueID()}"))
        if not tasks:
            raise ParseError("The file contained no activities.")
        return ParseResult(tasks=tasks, source_format=fmt, project_name=project_name, warnings=[])
    finally:
        os.unlink(tmp_path)

"""Builds small synthetic schedules in every supported format for tests."""
from __future__ import annotations

import csv
import io
import os
import tempfile
from datetime import date

ROWS = [
    # (wbs path, id, name, start, finish, duration)
    (["Construction", "Level 1"], "A1000", "Install Ductwork - Level 1", date(2026, 3, 2), date(2026, 3, 13), 10),
    (["Construction", "Level 1"], "A1010", "Pull Branch Wire - Level 1", date(2026, 3, 9), date(2026, 3, 13), 5),
    (["Construction", "Level 1"], "A1020", "Plumbing Rough In - Level 1", date(2026, 3, 2), date(2026, 3, 6), 5),
    (["Construction", "Level 1"], "A1030", "Hang and Finish Drywall - Level 1", date(2026, 3, 16), date(2026, 3, 27), 10),
    (["Construction", "Sitework"], "A2000", "Storm Sewer", date(2026, 1, 5), date(2026, 1, 16), 10),
    (["Construction", "Sitework"], "A2010", "Asphalt Paving", date(2026, 5, 4), date(2026, 5, 8), 5),
    (["Milestones"], "M100", "Substantial Completion", date(2026, 9, 30), date(2026, 9, 30), 0),
]


def xlsx_bytes(bold_wbs: bool = True) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font
    wb = Workbook()
    ws = wb.active
    ws.append(["ACME Builders - Project Schedule"])
    ws.append([])
    ws.append(["Activity ID", "Activity Name", "Original Duration", "Start", "Finish"])
    last = []
    for path, aid, name, s, f, d in ROWS:
        for lvl, p in enumerate(path):
            if lvl >= len(last) or last[lvl] != p:
                ws.append(["", ("  " * lvl) + p, None, None, None])
                ws.cell(ws.max_row, 2).font = Font(bold=bold_wbs)
        last = path
        ws.append([aid, ("  " * len(path)) + name, d, s, f])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def csv_bytes() -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Task Name", "WBS", "Duration", "Start Date", "End Date"])
    for path, aid, name, s, f, d in ROWS:
        w.writerow([name, " > ".join(path), f"{d} days", s.strftime("%m/%d/%Y"), f.strftime("%m/%d/%Y")])
    return buf.getvalue().encode()


def mpxj_bytes(kind: str) -> bytes:
    """kind: 'mspdi' (MS Project XML) or 'xer' (Primavera P6)."""
    from app.parsers.mpxj_reader import _ensure_jvm
    _ensure_jvm()
    import jpype
    from java.time import LocalDateTime  # type: ignore
    from org.mpxj import Duration, ProjectFile, TimeUnit  # type: ignore
    from org.mpxj.writer import FileFormat, UniversalProjectWriter  # type: ignore

    pf = ProjectFile()
    pf.getProjectProperties().setProjectTitle("Synthetic Project")
    cal = pf.addDefaultBaseCalendar()
    pf.setDefaultCalendar(cal)
    parents: dict[tuple, object] = {}
    for path, aid, name, s, f, d in ROWS:
        parent = None
        for i in range(len(path)):
            key = tuple(path[: i + 1])
            if key not in parents:
                t = (parent.addTask() if parent is not None else pf.addTask())
                t.setName(path[i])
                parents[key] = t
            parent = parents[key]
        t = parent.addTask()
        t.setName(name)
        t.setActivityID(aid)
        st, fi = LocalDateTime.of(s.year, s.month, s.day, 8, 0), LocalDateTime.of(f.year, f.month, f.day, 17, 0)
        t.setStart(st); t.setFinish(fi)
        t.setPlannedStart(st); t.setPlannedFinish(fi)
        t.setEarlyStart(st); t.setEarlyFinish(fi)
        t.setRemainingEarlyStart(st); t.setRemainingEarlyFinish(fi)
        t.setDuration(Duration.getInstance(d, TimeUnit.DAYS))
        if d == 0:
            t.setMilestone(True)
    for t in parents.values():
        t.setSummary(True)
    fmt = {"mspdi": FileFormat.MSPDI, "xer": FileFormat.XER}[kind]
    out = tempfile.NamedTemporaryFile(suffix="." + ("xml" if kind == "mspdi" else "xer"), delete=False)
    out.close()
    try:
        UniversalProjectWriter(fmt).write(pf, out.name)
        return open(out.name, "rb").read()
    finally:
        os.unlink(out.name)

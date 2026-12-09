"""HTTP API: upload a schedule, get classified tasks back; export filtered tasks to Excel.

Stateless by design so it scales horizontally behind a load balancer.
"""
from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .classify.classifier import Classifier, taxonomy_json
from .classify.taxonomy import ACTIVITY_TYPES
from .export import build_workbook
from .models import ParseError, Task
from .parsers import parse_file

MAX_UPLOAD_MB = int(os.environ.get("MAX_UPLOAD_MB", "100"))

app = FastAPI(title="Schedule Trade Filter", version="0.1.0")
app.add_middleware(GZipMiddleware, minimum_size=2048)

_default_classifier = Classifier()


def _classifier(custom_rules: Optional[list[dict]]) -> Classifier:
    return Classifier(custom_rules) if custom_rules else _default_classifier


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/taxonomy")
def taxonomy():
    return {"trades": taxonomy_json(),
            "activity_types": [n for n, _ in ACTIVITY_TYPES] + ["Installation / Work"]}


@app.post("/api/parse")
def parse(file: UploadFile = File(...), custom_rules: str = Form("[]")):
    t0 = time.perf_counter()
    data = file.file.read(MAX_UPLOAD_MB * 1024 * 1024 + 1)
    if len(data) > MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(413, f"File is larger than {MAX_UPLOAD_MB} MB.")
    if not data:
        raise HTTPException(400, "Empty file.")
    try:
        rules = json.loads(custom_rules or "[]")
    except json.JSONDecodeError:
        rules = []
    try:
        result = parse_file(data, file.filename or "upload")
    except ParseError as e:
        raise HTTPException(422, str(e)) from e
    t1 = time.perf_counter()
    _classifier(rules).classify_all(result.tasks)
    t2 = time.perf_counter()
    return {
        "file_name": file.filename,
        "project_name": result.project_name,
        "source_format": result.source_format,
        "pages": result.pages,
        "warnings": result.warnings,
        "timing_ms": {"parse": round((t1 - t0) * 1000), "classify": round((t2 - t1) * 1000)},
        "tasks": [t.to_json() for t in result.tasks],
    }


class ClassifyRequest(BaseModel):
    tasks: list[dict]
    custom_rules: list[dict] = []


@app.post("/api/classify")
def classify(req: ClassifyRequest):
    """Re-run classification (e.g. after the user adds a custom rule)."""
    clf = _classifier(req.custom_rules)
    out = []
    for d in req.tasks:
        t = Task(uid=d["uid"], name=d.get("name", ""), activity_id=d.get("activity_id", ""),
                 wbs_path=d.get("wbs_path") or [], duration_days=d.get("duration_days"),
                 milestone=bool(d.get("milestone")))
        clf.classify(t)
        out.append({"uid": t.uid, "trades": t.trades, "primary_trade": t.primary_trade,
                    "confidence": t.confidence, "match_reason": t.match_reason,
                    "activity_type": t.activity_type})
    return {"results": out}


class ExportRequest(BaseModel):
    tasks: list[dict]
    project_name: str = ""
    filter_summary: str = ""


@app.post("/api/export")
def export(req: ExportRequest):
    data = build_workbook(req.tasks, req.project_name, req.filter_summary)
    safe = re.sub(r"[^A-Za-z0-9._ -]+", "", req.project_name or "schedule").strip()[:60] or "schedule"
    return Response(
        data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{safe} - filtered tasks.xlsx"'})


# Serve the built frontend (single container deploy).
_dist = Path(os.environ.get("FRONTEND_DIST", Path(__file__).resolve().parents[2] / "frontend" / "dist"))
if _dist.is_dir():
    app.mount("/assets", StaticFiles(directory=_dist / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = _dist / path
        if path and f.is_file() and _dist in f.resolve().parents:
            return FileResponse(f)
        return FileResponse(_dist / "index.html")

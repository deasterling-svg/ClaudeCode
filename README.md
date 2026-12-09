# Schedule Trade Filter

Upload a general contractor's schedule in almost any format. The app finds every
activity, tags each one with its trade (HVAC, electrical, drywall and others), and lets you
filter, view a timeline and export to Excel.

## Use it

**Everything runs in the browser.** The schedule file is never uploaded: parsing (pdf.js, ExcelJS),
classification and the Excel export all happen in the viewer's tab, in a background worker.

* Shared as a claude.ai artifact, built from `frontend/` (`npm run build` → `frontend/dist`).
* Or host `frontend/dist` on any static web server or file share; it uses relative paths and needs no backend.
* Development: `cd frontend && npm install && npm run dev`.

The browser engine lives in `frontend/src/engine/` (`pdf.ts`, `tabular.ts`, `native.ts`, `classifier.ts`,
`export.ts`). `taxonomy.json` is generated from `backend/app/classify/taxonomy.py`; the Python
`backend/` remains the reference implementation and test bed (and still offers MPXJ for `.mpp`).

## What it reads

| Format | How |
|---|---|
| **PDF** printouts from Primavera P6, MS Project, Procore-style web schedulers and similar tools | Detects the column headers, ignores the Gantt area, rebuilds rows (including wrapped names) and recovers the WBS hierarchy from band colors, bold text and indentation |
| **Excel / CSV** | Finds the header row automatically. Hierarchy comes from an outline-level or WBS column, or from bold rows and indentation |
| **Primavera P6** `.xer` and P6 XML, **MS Project** XML | Read directly in the browser |
| **MS Project** `.mpp` | Not readable in the browser: save as XML from MS Project (or use the Python backend, which uses [MPXJ](https://www.mpxj.org)) |

Scanned or image-only PDFs aren't supported yet (planned: OCR plus the AI fallback).

## How trades are classified

`backend/app/classify/taxonomy.py` covers about 35 trades grouped by CSI division, from sitework
through MEP, low voltage, fire alarm, specialties, conveying and baggage handling. It includes GC
shorthand such as OH/IW rough, SOG, AWB, TAB, Cx, CHW/HHW, ATS and Div 10.

* The longest phrase wins: "ceiling tile" counts as ACT, not tile, and "fire tape" counts as drywall, not fire protection.
* Location words are ignored: in "Tape & Finish – Elec Rm" or "Trim in Hard Ceilings", the room or ceiling is a location, not the trade.
* A task can belong to several trades. "MEP OH Rough" appears under HVAC, Plumbing and Electrical.
* When the task name is unclear, the WBS path decides (for example, "Fabricate & Deliver" under "Light Fixtures" is electrical), with lower confidence.
* **Custom rules** in the UI teach it subcontractor names and project shorthand, such as "Manganaro" → Drywall.
* Users can override any task's trade by clicking it.

An AI pass using the Claude API for low-confidence and unclassified tasks is planned and is not part of the MVP.

## Run locally

```bash
# backend (Python 3.11+, Java 11+ for .mpp/.xer)
cd backend && pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# frontend (Node 20+) – dev server proxies /api to :8000
cd frontend && npm install && npm run dev
```

Or run everything in one container:

```bash
docker build -t schedule-trade-filter .
docker run -p 8000:8000 schedule-trade-filter
```

## Tests

```bash
cd backend && python -m pytest -q
```

Synthetic fixtures cover Excel, CSV, MS Project XML and P6 XER. Real GC PDFs are **not committed**
because they are client data. Put them in `samples/` (git-ignored) to run the PDF regression tests.

## Performance (8 real GC PDFs)

| Schedule | Pages | Activities | Parse + classify |
|---|---|---|---|
| UTHealth PHERB (P6) | 127 | 5,544 | ~3.2 s |
| MD Anderson BPS2 (P6) | 61 | 2,695 | ~1.7 s |
| Others (P6, Pepper, Opus, Hensel Phelps, JE Dunn) | 3–16 | 200–620 | < 1 s |

## Architecture

* `backend/app/parsers/`: one parser per format, all producing the same `Task` model
* `backend/app/classify/`: taxonomy and classifier
* `backend/app/main.py`: API (`/api/parse`, `/api/classify`, `/api/export`, `/api/taxonomy`)
* `frontend/`: React and Vite UI (virtualized table and timeline, filters, rules, export)

The API is stateless, so it scales horizontally. Planned next steps for multi-user use are sign-in,
saved projects and a shared rule library per company.

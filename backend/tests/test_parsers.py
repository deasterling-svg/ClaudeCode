import os
from pathlib import Path

import pytest

from app.classify.classifier import Classifier
from app.parsers import parse_file
from app.parsers.common import parse_date, parse_duration
from tests import fixtures

SAMPLES = Path(__file__).resolve().parents[2] / "samples"
EXPECTED_NAMES = {r[2] for r in fixtures.ROWS}


def _check(result, with_ids=True):
    names = {t.name for t in result.tasks}
    assert EXPECTED_NAMES <= names
    duct = next(t for t in result.tasks if t.name.startswith("Install Ductwork"))
    assert str(duct.start) == "2026-03-02" and str(duct.finish) == "2026-03-13"
    assert duct.wbs_path[-2:] == ["Construction", "Level 1"]
    Classifier().classify_all(result.tasks)
    assert duct.primary_trade == "hvac"


def test_xlsx():
    _check(parse_file(fixtures.xlsx_bytes(), "s.xlsx"))


def test_csv():
    _check(parse_file(fixtures.csv_bytes(), "s.csv"))


@pytest.mark.parametrize("kind,ext", [("mspdi", "xml"), ("xer", "xer")])
def test_native(kind, ext):
    _check(parse_file(fixtures.mpxj_bytes(kind), f"s.{ext}"))


@pytest.mark.parametrize("text,expected", [
    ("20-May-25 A", ("2025-05-20", True)), ("07-Oct-26*", ("2026-10-07", False)),
    ("04/14/26 A", ("2026-04-14", True)), ("Mon 5/4/26", ("2026-05-04", False)),
    ("08/10/2026", ("2026-08-10", False)), ("2026-05-12", ("2026-05-12", False)),
])
def test_dates(text, expected):
    d, actual = parse_date(text)
    assert (d.isoformat(), actual) == expected


def test_durations():
    assert parse_duration("10d") == 10 and parse_duration("315 d") == 315
    assert parse_duration("2 wks") == 10 and parse_duration("1h 36min") is None


# Real GC schedules are not committed (client data). Drop PDFs in /samples to run these.
PDF_EXPECT = {
    "KBC_-_Overall_28Apr26.pdf": 195,
    "HMHCT_-_Filtered_Schedule_2025.02.14.pdf": 600,
    "2024.01.19_-_UTHealth_PHERB_Project_Schedule.pdf": 5400,
    "Canal_Crossing.pdf": 220,
    "Core5_Global_Connect_-_Schedule_Update_2026.10.26.pdf": 290,
}


@pytest.mark.parametrize("fname,min_tasks", PDF_EXPECT.items())
def test_sample_pdfs(fname, min_tasks):
    p = SAMPLES / fname
    if not p.exists():
        pytest.skip("sample not present")
    r = parse_file(p.read_bytes(), fname)
    assert len(r.tasks) >= min_tasks
    assert sum(1 for t in r.tasks if t.start or t.finish) == len(r.tasks)
    Classifier().classify_all(r.tasks)
    unclassified = sum(1 for t in r.tasks if not t.trades) / len(r.tasks)
    assert unclassified < 0.05

import pytest

from app.classify.classifier import Classifier
from app.models import Task

C = Classifier()


def cls(name, wbs=()):
    t = Task(uid=1, name=name, wbs_path=list(wbs))
    C.classify(t)
    return t


@pytest.mark.parametrize("name,trade", [
    ("Install Ductwork - Level 3", "hvac"),
    ("Grilles / Registers / Diffusers Trim - L1B", "hvac"),
    ("CHW / HHW Rough - L1D Mech. Rm", "hvac"),
    ("Test and Balance", "hvac"),
    ("Pull Branch Wire - Level 7 Area A", "electrical"),
    ("SFE - Mobilize Energize Normal Gear", "electrical"),
    ("Power to HVAC", "electrical"),
    ("Tape & Finish Drywall - L3A Elec Rm", "drywall"),
    ("Frame Top-Out One Side and Fire Tape Corridor/Priority Walls - SC-1E", "drywall"),
    ("Mechanical Rough In Hard Ceilings - Level 2 Area A", "hvac"),
    ("Fire Alarm Trim Out in Ceiling Tile - Level 9 Area A", "fire_alarm"),
    ("Sprinkler Trim Out in Hard Ceilings - Level 8 Area A", "fire_protection"),
    ("Ceiling Tile", "ceilings"),
    ("Hard Tile Install", "tile"),
    ("Prime & Paint - Stair 2", "painting"),
    ("Set Stairs - Stair 2 Levels 7-10", "misc_metals"),
    ("Central Ave Domestic & Fire Tap", "site_utilities"),
    ("Remove Reshores - L3-B", "concrete"),
    ("AWB Install", "waterproofing"),
    ("Div 10 Install", "specialties"),
    ("Elevators", "conveying"),
    ("JED Punch", "closeout"),
    ("Install Plumbing Fixtures - Level 5 Area C", "plumbing"),
    ("Low Voltage OH Rough / Inspections", "low_voltage"),
    ("Clearing and Grubbing", "earthwork"),
    ("Asphalt & Paving", "paving"),
])
def test_primary_trade(name, trade):
    assert cls(name).primary_trade == trade


def test_mep_hits_each_discipline():
    t = cls("MEP OH Rough - C2")
    assert {"mep_general", "hvac", "plumbing", "electrical"} <= set(t.trades)


def test_wbs_fallback():
    t = cls("Fabricate & Deliver", ["Procurement", "Light Fixtures"])
    assert t.primary_trade == "electrical" and t.confidence in ("medium", "low")


def test_custom_rule():
    c = Classifier([{"phrase": "Manganaro", "trade": "drywall"}])
    t = Task(uid=1, name="Manganaro - Top Out Priority Walls - C2-3")
    c.classify(t)
    assert t.primary_trade == "drywall"
    t = Task(uid=2, name="Manganaro - Mobilize")
    c.classify(t)
    assert "drywall" in t.trades


def test_activity_type():
    assert cls("Light Fixtures - Fabricate & Deliver").activity_type == "Procurement"
    assert cls("Prep & Submit Shop Drawings - Fire Sprinklers").activity_type == "Submittal / Design"

"""PCR results on a worksheet (pcr_results.py): what is stored, who may overwrite
what, and that nothing reaches an analysis row. In-memory SQLite, no live stack."""
import copy
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from auth import get_current_user
from database import Base, get_db
from main import app
from models import AuditLog, PcrResultPlate, User, Worksheet, WorksheetItem


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    session.add_all([
        User(id=1, email="a@x.test", hashed_password="x", first_name="Ana", last_name="One"),
        User(id=2, email="b@x.test", hashed_password="x", first_name="Bo", last_name="Two"),
    ])
    session.commit()
    yield session
    session.close()


@pytest.fixture
def client(db):
    app.dependency_overrides[get_db] = lambda: db
    act_as(1)
    yield TestClient(app)
    app.dependency_overrides.clear()


def act_as(user_id):
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=user_id, role="standard")


def worksheet(db, *sample_ids, status="open"):
    ws = Worksheet(title="PCR", status=status)
    db.add(ws)
    db.flush()
    for n, sid in enumerate(sample_ids):
        db.add(WorksheetItem(worksheet_id=ws.id, sample_uid=f"mk1://{ws.id}-{sid}", sample_id=sid, sort_order=n))
    db.commit()
    return ws.id


def entry(sid, ct="Undetermined"):
    return {"id": sid, "identity": "", "order": "", "due": "", "priority": "",
            "bac": [{"ct": ct, "ipc": 28.5, "pos": "A6"}],
            "fun": [{"ct": "Undetermined", "ipc": 27, "pos": "A7"}]}


def plate(*sample_ids, key="2026-11-06 115132"):
    return {"key": key, "fileName": "run.xls",
            "experiment": {"name": key, "created": "2026-11-06 11:51:32", "runEnd": "", "instrument": "QS"},
            "hasWells": True, "wellCheck": {"total": 4, "mismatched": 0}, "warnings": [],
            "controls": [entry("NPC")], "samples": [entry(s) for s in sample_ids],
            "cutoffs": {"targetCt": 37, "ipcCt": 37}}


def apply(client, ws, p):
    r = client.post(f"/worksheets/{ws}/pcr-results", json=p)
    assert r.status_code == 201, r.text
    return r.json()


def listed(client, ws):
    return client.get(f"/worksheets/{ws}/pcr-results").json()["plates"]


def test_an_applied_plate_reads_back_exactly_with_who_and_when(client, db):
    ws = worksheet(db, "P-1-S01")
    p = plate("P-1-S01", "R&D water")
    made = apply(client, ws, p)
    assert (made["plate"], made["revision"], made["applied_by"]) == (p, 1, "Ana One")
    assert listed(client, ws) == [made]
    log = db.query(AuditLog).filter_by(operation="pcr_results_applied").one()
    assert (log.entity_id, log.details["samples"]) == (str(ws), 2)


def test_a_settings_save_leaves_results_alone(client, db):
    ws = worksheet(db, "P-1-S01")
    made = apply(client, ws, plate("P-1-S01"))
    assert client.put(f"/worksheets/{ws}", json={"bench_config": {"overage": 1.2}}).status_code == 200
    assert listed(client, ws) == [made]


def test_a_hand_change_is_stamped_by_the_server_and_logged(client, db):
    ws = worksheet(db, "P-1-S01", "P-2-S01")
    made = apply(client, ws, plate("P-1-S01", "P-2-S01"))
    url = f"/worksheets/{ws}/pcr-results/{made['id']}"

    p = copy.deepcopy(made["plate"])
    p["samples"][0]["bac"][0]["hand"] = {"call": "D", "stamps": {"call": {"at": "1999", "by": "Forged"}}}
    one = client.put(url, json={"plate": p, "revision": 1}).json()
    hand = one["plate"]["samples"][0]["bac"][0]["hand"]
    assert (hand["call"], hand["stamps"]["call"]["by"], one["revision"]) == ("D", "Ana One", 2)
    assert hand["stamps"]["call"]["at"] > "2026"

    # another analyst's change leaves the first one's name and time as they were
    act_as(2)
    p = copy.deepcopy(one["plate"])
    p["samples"][1]["fun"][0]["hand"] = {"ct": 30.5}
    p["samples"][0]["bac"][0]["hand"]["ipc"] = 29.5  # beside Ana's call, on the same well
    two = client.put(url, json={"plate": p, "revision": 2}).json()
    stamps = two["plate"]["samples"][0]["bac"][0]["hand"]["stamps"]
    assert stamps["call"] == hand["stamps"]["call"]
    assert stamps["ipc"]["by"] == "Bo Two"
    assert two["plate"]["samples"][1]["fun"][0]["hand"]["stamps"]["ct"]["by"] == "Bo Two"

    logs = db.query(AuditLog).filter_by(operation="pcr_results_updated").order_by(AuditLog.id).all()
    assert [[(w["sample"], w["target"]) for w in g.details["wells"]] for g in logs] == [
        [("P-1-S01", "bac")], [("P-1-S01", "bac"), ("P-2-S01", "fun")]]
    assert logs[1].details["wells"][1]["to"]["hand"]["ct"] == 30.5


@pytest.mark.parametrize("second", ["B6", "A6"])  # A6: a file listing two wells at one position
def test_a_hand_change_copied_to_another_well_gets_its_own_name(client, db, second):
    ws = worksheet(db, "P-1-S01")
    p = plate("P-1-S01")
    p["samples"][0]["bac"].append({"ct": 33.0, "ipc": 28, "pos": second})
    made = apply(client, ws, p)
    url = f"/worksheets/{ws}/pcr-results/{made['id']}"
    p = copy.deepcopy(made["plate"])
    p["samples"][0]["bac"][0]["hand"] = {"call": "ND"}
    one = client.put(url, json={"plate": p, "revision": 1}).json()["plate"]
    ana = one["samples"][0]["bac"][0]["hand"]

    act_as(2)
    p = copy.deepcopy(one)
    # copied onto the second well
    p["samples"][0]["bac"][1]["hand"] = dict(ana)
    if second == "B6":  # and the wells listed the other way round
        p["samples"][0]["bac"].reverse()
    two = client.put(url, json={"plate": p, "revision": 2}).json()["plate"]["samples"][0]["bac"]
    assert {w["ct"]: w["hand"]["stamps"]["call"]["by"] for w in two} == {"Undetermined": "Ana One", 33: "Bo Two"}


def test_a_stale_view_cannot_overwrite_or_remove(client, db):
    ws = worksheet(db, "P-1-S01")
    made = apply(client, ws, plate("P-1-S01"))
    url = f"/worksheets/{ws}/pcr-results/{made['id']}"
    p = made["plate"]
    p["cutoffs"]["targetCt"] = 38
    assert client.put(url, json={"plate": p, "revision": 1}).status_code == 200
    assert client.put(url, json={"plate": p, "revision": 1}).status_code == 409
    assert client.delete(url, params={"revision": 1}).status_code == 409
    assert listed(client, ws)[0]["plate"]["cutoffs"]["targetCt"] == 38


def test_one_export_is_not_applied_twice_and_keeps_its_name(client, db):
    ws = worksheet(db, "P-1-S01")
    made = apply(client, ws, plate("P-1-S01"))
    assert client.post(f"/worksheets/{ws}/pcr-results", json=plate("P-1-S01")).status_code == 409
    r = client.put(f"/worksheets/{ws}/pcr-results/{made['id']}",
                   json={"plate": plate("P-1-S01", key="other"), "revision": 1})
    assert r.status_code == 400


def test_removed_results_leave_the_list_but_not_the_database(client, db):
    ws = worksheet(db, "P-1-S01")
    made = apply(client, ws, plate("P-1-S01"))
    url = f"/worksheets/{ws}/pcr-results/{made['id']}"
    assert client.delete(url, params={"revision": 1}).status_code == 200
    assert listed(client, ws) == []
    row = db.get(PcrResultPlate, made["id"])
    assert (row.removed_by_user_id, row.data["samples"][0]["id"]) == (1, "P-1-S01")
    assert client.put(url, json={"plate": made["plate"], "revision": 1}).status_code == 404
    apply(client, ws, plate("P-1-S01"))  # and it can be applied again


def test_a_worksheet_holding_results_is_not_deleted_with_them(client, db):
    ws = worksheet(db, "P-1-S01")
    made = apply(client, ws, plate("P-1-S01"))
    assert client.delete(f"/worksheets/{ws}").status_code == 409
    assert (len(listed(client, ws)), db.query(WorksheetItem).count()) == (1, 1)
    client.delete(f"/worksheets/{ws}/pcr-results/{made['id']}", params={"revision": 1})
    assert client.delete(f"/worksheets/{ws}").status_code == 200


def test_a_rerun_on_another_worksheet_is_seen_from_both(client, db):
    first, second = worksheet(db, "P-1-S01", "P-2-S01"), worksheet(db, "P-1-S01")
    unrelated = worksheet(db, "P-9-S01")
    a = apply(client, first, plate("P-1-S01", "P-2-S01"))
    b = apply(client, second, plate("P-1-S01", key="rerun"))
    apply(client, unrelated, plate("P-9-S01"))
    for ws in (first, second):
        assert [p["id"] for p in listed(client, ws)] == [a["id"], b["id"]]
    # seen, but changed only from its own worksheet
    r = client.put(f"/worksheets/{second}/pcr-results/{a['id']}", json={"plate": a["plate"], "revision": 1})
    assert r.status_code == 404


def test_a_completed_worksheet_is_read_only(client, db):
    ws = worksheet(db, "P-1-S01")
    made = apply(client, ws, plate("P-1-S01"))
    db.get(Worksheet, ws).status = "completed"
    db.commit()
    url = f"/worksheets/{ws}/pcr-results"
    assert client.post(url, json=plate("P-1-S01", key="late")).status_code == 409
    assert client.put(f"{url}/{made['id']}", json={"plate": made["plate"], "revision": 1}).status_code == 409
    assert client.delete(f"{url}/{made['id']}", params={"revision": 1}).status_code == 409
    assert len(listed(client, ws)) == 1
    assert client.get("/worksheets/999/pcr-results").status_code == 404


@pytest.mark.parametrize("spoil", [
    lambda p: p["samples"][0]["bac"][0].update(ct="abc"),
    lambda p: p["samples"][0]["bac"][0].update(ct=-1),
    lambda p: p["samples"][0]["bac"][0].update(hand={"call": "PASS"}),
    lambda p: p["samples"][0].update(verdict="pass"),
    lambda p: p["cutoffs"].update(targetCt=0),
    lambda p: p["experiment"].update(created="yesterday"),
    lambda p: p.pop("controls"),
    lambda p: p["samples"].append(entry(" p-1-s01 ")),
])
def test_a_malformed_plate_is_refused(client, db, spoil):
    ws = worksheet(db, "P-1-S01")
    p = plate("P-1-S01")
    spoil(p)
    assert client.post(f"/worksheets/{ws}/pcr-results", json=p).status_code == 422
    assert listed(client, ws) == []


def test_cutoffs_default_to_37_and_a_new_setting_is_stamped_and_logged(client, db):
    ws = worksheet(db, "P-1-S01")
    made = apply(client, ws, plate("P-1-S01"))
    url = f"/worksheets/{ws}/pcr-results"
    assert client.get(url).json()["cutoffs"] == {"targetCt": 37, "ipcCt": 37}
    for target in (38.5, 36):
        assert client.put("/pcr-results/cutoffs", json={"targetCt": target, "ipcCt": 37}).status_code == 200
    body = client.get(url).json()
    assert (body["cutoffs"]["targetCt"], body["cutoffs"]["setBy"]) == (36, "Ana One")
    assert body["plates"] == [made]  # an applied plate keeps its own
    assert db.query(AuditLog).filter_by(operation="pcr_cutoffs_set").count() == 2
    assert client.put("/pcr-results/cutoffs", json={"targetCt": 51, "ipcCt": 37}).status_code == 422
    # the general settings route would skip the check, the stamp and the log
    act_as(1)
    r = client.put("/settings/pcr_result_cutoffs", json={"value": '{"targetCt": 1}'})
    assert r.status_code == 400
    assert client.delete("/settings/pcr_result_cutoffs").status_code == 400
    assert client.get(url).json()["cutoffs"]["targetCt"] == 36

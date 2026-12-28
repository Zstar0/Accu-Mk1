"""Tests for GET /reports/sla-at-risk. The rules live in test_sla_at_risk.py."""
from datetime import datetime, time, timedelta
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

import main as main_module
import ready_to_publish_cache
from auth import get_current_user
from database import get_db
from main import app
from ready_to_publish import FlagIn, FlagTypeIn, SampleIn, TierIn
from sla_engine import BusinessSchedule

client = TestClient(app)
URL = "/reports/sla-at-risk"


@pytest.fixture(autouse=True)
def _clear_cache():
    ready_to_publish_cache.invalidate()
    yield
    ready_to_publish_cache.invalidate()


def _sample(pk, sid, days_ago=20):
    return SampleIn(pk=pk, sample_id=sid, status="sample_received", order="WP-7001", client="Acme",
                    email="lab@acme.test", date_received=datetime.utcnow() - timedelta(days=days_ago), lot="L1",
                    analytes=("BPC-157",), external_uid=f"U{pk}")


@pytest.fixture
def use(monkeypatch):
    inputs = {
        "samples": [_sample(1, "P-1"), _sample(2, "P-2"), _sample(3, "P-3"),
                    _sample(4, "P-4", days_ago=60)],
        "line_states_by_pk": {i: {"HPLC-PUR": "verified", "STER-PCR": "assigned"} for i in (1, 2, 3, 4)},
        "flags": [FlagIn(id=4, sample_id="P-1", type_slug="r", status="open", title="Send it")],
        "flag_types": [FlagTypeIn(slug="r", label="Ready for Publish", color="#088000")],
        "priorities": {}, "services_of": {},
        "effective_priorities": {"U1": {"key": "rush", "rank": 30, "source_level": "order", "source_id": "WP-1"}},
        "tiers": [TierIn(id=1, name="Standard", target_minutes=1440, is_default=True)],
        "groups": [], "holidays": frozenset(),
        "schedule": BusinessSchedule(open_time=time(9, 0), close_time=time(17, 0),
                                     timezone="America/Los_Angeles", working_days=frozenset({0, 1, 2, 3, 4})),
    }
    extras = {
        "waiting": [FlagIn(id=5, sample_id="P-2", type_slug="waiting_on_customer", status="open",
                           title="Confirm lot", created_at=datetime(2026, 9, 1))],
        "waiting_type": FlagTypeIn(slug="waiting_on_customer", label="Waiting on Customer", color="#8b5cf6"),
        "titles": {"STER-PCR": "Sterility PCR"},
    }

    def _fake_db():
        yield MagicMock()

    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: MagicMock(id=1))
    monkeypatch.setitem(app.dependency_overrides, get_db, _fake_db)
    loader = MagicMock(return_value=inputs)
    monkeypatch.setattr(main_module, "_load_ready_to_publish_inputs", loader)
    monkeypatch.setattr(main_module, "_load_sla_at_risk_extras", lambda db: extras)
    monkeypatch.setattr(main_module, "_test_order_senaite_ids", lambda: {"P-3"})
    return loader


def test_requires_auth():
    assert client.get(URL).status_code == 401


def test_payload(use):
    r = client.get(URL)
    assert r.status_code == 200, r.text
    body = r.json()
    assert [(x["sample_id"], x["waiting_on"], x["ready"]) for x in body["rows"]] == [
        ("P-1", ["Sterility PCR"], False)]
    assert [(p["sample_id"], p["label"], p["title"]) for p in body["parked"]] == [
        ("P-2", "Waiting on Customer", "Confirm lot")]
    assert body["totals"] == {"late": 1, "at_risk": 0, "orders": 1, "old": 1, "parked": 1}
    assert [x["sample_id"] for x in body["old"]] == ["P-4"]


def test_response_model_declares_every_engine_key(use):
    """FastAPI drops undeclared keys silently, so compare against the engine."""
    raw = main_module._build_sla_at_risk_payload(MagicMock())
    body = client.get(URL).json()
    assert set(raw) == set(body)
    assert raw["rows"] and raw["old"] and raw["parked"]

    def walk(a, b, path):
        if isinstance(a, dict) and isinstance(b, dict):
            assert set(a) <= set(b), f"{path}: dropped {set(a) - set(b)}"
            for k in a:
                walk(a[k], b[k], f"{path}.{k}")
        elif isinstance(a, list) and a:
            walk(a[0], b[0], f"{path}[]")
    walk(raw["rows"], body["rows"], "rows")
    walk(raw["old"], body["old"], "old")
    walk(raw["parked"], body["parked"], "parked")


def test_cached_until_a_publish_clears_it(use):
    client.get(URL)
    client.get(URL)
    assert use.call_count == 1
    ready_to_publish_cache.invalidate()
    client.get(URL)
    assert use.call_count == 2


def test_does_not_share_a_cache_entry_with_ready_to_publish(use):
    client.get(URL)
    rtp = client.get("/reports/ready-to-publish").json()
    assert "flag_types" in rtp and [r["sample_id"] for r in rtp["rows"]] == ["P-1"]


def test_loader_failure_is_503(use):
    use.side_effect = RuntimeError("db down")
    assert client.get(URL).status_code == 503


def test_extras_loader_reads_direct_and_linked_open_flags(db_session):
    from flags.models import FlagEntityLink, FlagFlag
    from models import AnalysisService, FlagType
    db = db_session
    db.add(FlagType(slug="waiting_on_customer", label="Waiting on Customer", color="#8b5cf6", kind="issue"))
    db.add(AnalysisService(title="Sterility PCR", keyword="STER-PCR"))

    def add(sid, status="open", type_="waiting_on_customer"):
        f = FlagFlag(entity_type="sample", entity_id=sid, type=type_, kind="issue", status=status,
                     title=f"about {sid}", created_by=1)
        db.add(f)
        db.flush()
        return f
    linked = add("P-1")
    db.add(FlagEntityLink(flag_id=linked.id, entity_type="sample", entity_id="P-2"))
    add("P-3", status="resolved")
    add("P-4", type_="blocker")
    db.commit()
    out = main_module._load_sla_at_risk_extras(db)
    assert sorted(f.sample_id for f in out["waiting"]) == ["P-1", "P-2"]
    assert out["waiting_type"].label == "Waiting on Customer"
    svc = db.query(AnalysisService).filter_by(keyword="STER-PCR").one()
    assert out["titles"] == {"STER-PCR": "Sterility PCR", f"svc:{svc.id}": "Sterility PCR"}

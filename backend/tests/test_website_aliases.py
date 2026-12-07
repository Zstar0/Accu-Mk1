"""Website-offered COA display aliases (2026-12-02): the per-alias website
switch + customer limit on a peptide, the /s2s/peptides feed, and the
customer's pick arriving on the creation signal (meta CoaAliases)."""
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from auth import get_current_user
from database import Base, get_db
from main import app
from models import Peptide, SampleAnalyteAlias
from sub_samples.service import upsert_sample_from_signal
from tests.test_registry_signal import _signal_meta


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False},
                           poolclass=StaticPool)
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine)()
    yield s
    s.close()


@pytest.fixture
def client(db):
    prev = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=7, email="t@example.test")
    yield TestClient(app)
    app.dependency_overrides.clear()
    app.dependency_overrides.update(prev)


@pytest.fixture
def reta(db):
    p = Peptide(name="Retatrutide", abbreviation="RETA", active=True,
                display_aliases=["GLP-3", "RT-3", "Lab Only"],
                website_aliases={"GLP-3": [], "RT-3": [{"id": 42, "label": "a@b.test"}]})
    db.add(p)
    db.add(Peptide(name="BPC-157", abbreviation="BPC157", active=True,
                   display_aliases=["Body Protect"], website_aliases={"Body Protect": []}))
    db.commit()
    return p


def _picks(db, sample_id):
    return {r.slot: r.alias for r in db.execute(select(SampleAnalyteAlias).where(
        SampleAnalyteAlias.senaite_sample_id == sample_id)).scalars()}


# ── peptide config ─────────────────────────────────────────────────────────

def test_put_stores_website_aliases_and_drops_unapproved_keys(client, db, reta):
    r = client.put(f"/peptides/{reta.id}", json={"website_aliases": {
        "GLP-3": [{"id": 9, "label": "x@y.test"}], "Never Approved": []}})
    assert r.status_code == 200, r.text
    assert r.json()["website_aliases"] == {"GLP-3": [{"id": 9, "label": "x@y.test"}]}


def test_removing_an_approved_alias_takes_it_off_the_website(client, db, reta):
    r = client.put(f"/peptides/{reta.id}", json={"display_aliases": ["GLP-3"]})
    assert r.status_code == 200, r.text
    assert r.json()["website_aliases"] == {"GLP-3": []}
    r = client.put(f"/peptides/{reta.id}", json={"display_aliases": None})
    assert r.json()["website_aliases"] is None


@pytest.mark.parametrize("bad", [{"GLP-3": [{"id": 0}]}, {"GLP-3": [{"id": "abc"}]}, {"GLP-3": "all"}])
def test_put_rejects_malformed_customers(client, reta, bad):
    assert client.put(f"/peptides/{reta.id}", json={"website_aliases": bad}).status_code == 422


# ── /s2s/peptides ──────────────────────────────────────────────────────────

def test_s2s_feed_lists_website_aliases_and_fails_closed(client, db, reta, monkeypatch):
    monkeypatch.setenv("ACCUMK1_INTERNAL_SERVICE_TOKEN", "tok")
    # A limited alias whose customer entry is unreadable must NOT widen to everyone.
    reta.website_aliases = {**reta.website_aliases, "Lab Only": [{"id": "junk"}], "Gone": []}
    db.commit()
    r = client.get("/s2s/peptides", headers={"X-Service-Token": "tok"})
    assert r.status_code == 200, r.text
    rows = {p["name"]: p for p in r.json()["peptides"]}
    assert rows["Retatrutide"]["website_aliases"] == [
        {"alias": "GLP-3", "customer_ids": []}, {"alias": "RT-3", "customer_ids": [42]}]
    assert rows["BPC-157"]["website_aliases"] == [{"alias": "Body Protect", "customer_ids": []}]


# ── the customer's pick on the creation signal ─────────────────────────────

def test_signal_pick_is_written_to_the_matching_slot(db, reta):
    upsert_sample_from_signal(db, "P-3001", "AR_1", _signal_meta(
        uid="AR_1", Analyte1Peptide="Retatrutide - Identity (HPLC)",
        Analyte2Peptide="BPC-157", CoaAliases={"retatrutide": " GLP-3 ", "BPC-157": "Body Protect"}))
    assert _picks(db, "P-3001") == {1: "GLP-3", 2: "Body Protect"}


@pytest.mark.parametrize("picks", [
    {"Retatrutide": "Lab Only"},        # approved, not offered on the website
    {"Retatrutide": "Made Up"},         # not approved at all
    {"Retatrutide": "Body Protect"},    # another peptide's alias
    {"Semaglutide": "GLP-3"},           # peptide not on this sample
    {"Retatrutide": 7}, "GLP-3", [],    # malformed
])
def test_signal_bad_pick_is_ignored_and_the_sample_is_still_created(db, reta, picks):
    row = upsert_sample_from_signal(db, "P-3002", "AR_2", _signal_meta(
        uid="AR_2", Analyte1Peptide="Retatrutide", CoaAliases=picks))
    assert row.sample_id == "P-3002" and _picks(db, "P-3002") == {}


def test_resignal_never_rewrites_a_pick(db, reta):
    meta = _signal_meta(uid="AR_3", Analyte1Peptide="Retatrutide", CoaAliases={"Retatrutide": "GLP-3"})
    upsert_sample_from_signal(db, "P-3003", "AR_3", meta)
    db.commit()
    upsert_sample_from_signal(db, "P-3003", "AR_3", {**meta, "CoaAliases": {"Retatrutide": "RT-3"}})
    assert _picks(db, "P-3003") == {1: "GLP-3"}

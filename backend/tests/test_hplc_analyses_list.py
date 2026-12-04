"""GET /hplc/analyses lists summary columns only, with a bounded page size.

It used to load whole rows, raw_data included (about 1.5 MB each). A pager
asking for limit=1000 took the backend from 950 MB to 4.9 GB (2026-12-02).
"""
from datetime import datetime
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import main
from auth import get_current_user
from database import Base, get_db
from models import HPLCAnalysis, Peptide

HEAVY = ("raw_data", "chromatogram_data", "calculation_trace", "debug_log")


@pytest.fixture
def client_and_sql():
    engine = create_engine("sqlite://", poolclass=StaticPool,
                           connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    with Session() as s:
        pep = Peptide(name="HPLC list test", abbreviation="TST-HPLC-LIST")
        s.add(pep)
        s.flush()
        for i in range(3):
            s.add(HPLCAnalysis(
                sample_id_label=f"P-90{i}", peptide_id=pep.id,
                stock_vial_empty=1, stock_vial_with_diluent=2, dil_vial_empty=1,
                dil_vial_with_diluent=2, dil_vial_with_diluent_and_sample=3,
                purity_percent=99.0, raw_data={"injections": "x" * 1000},
                created_at=datetime(2026, 12, 1, 0, i),
            ))
        s.commit()
    sql = []
    event.listen(engine, "before_cursor_execute",
                 lambda conn, cur, statement, *rest: sql.append(statement))

    def _db():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    main.app.dependency_overrides[get_db] = _db
    main.app.dependency_overrides[get_current_user] = lambda: MagicMock(id=1, role="standard")
    yield TestClient(main.app), sql
    main.app.dependency_overrides.clear()


def test_list_returns_summary_without_heavy_columns(client_and_sql):
    client, sql = client_and_sql
    r = client.get("/hplc/analyses?limit=2")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["total"] == 3
    assert [i["sample_id_label"] for i in body["items"]] == ["P-902", "P-901"]
    assert body["items"][0]["peptide_abbreviation"] == "TST-HPLC-LIST"
    assert body["items"][0]["purity_percent"] == 99.0
    reads = [s for s in sql if "hplc_analyses" in s]
    assert reads
    assert not [c for c in HEAVY for s in reads if c in s], reads


def test_list_limit_is_bounded(client_and_sql):
    client, _ = client_and_sql
    assert client.get("/hplc/analyses?limit=1000").status_code == 200
    assert client.get("/hplc/analyses?limit=1001").status_code == 422
    assert client.get("/hplc/analyses?limit=0").status_code == 422
    assert client.get("/hplc/analyses?offset=-1").status_code == 422

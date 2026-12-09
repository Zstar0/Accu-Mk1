"""HPLC profile COA text on the wire for COABuilder's page-1 panel."""
from types import SimpleNamespace

from coa.wire_document import _add_page1_notes, _page1_notes

NATIVE, LEGACY = "hplc-purity-identity", "hplcpurity_identity"


def _profile(db, key, **fields):
    from models import AnalysisProfile
    prof = db.execute(
        AnalysisProfile.__table__.select().where(AnalysisProfile.key == key)
    ).first()
    if prof is None:
        db.add(AnalysisProfile(key=key, name=key, is_addon=False, **fields))
    else:
        db.query(AnalysisProfile).filter(AnalysisProfile.key == key).update(fields)
    db.flush()


def _parent(*keys):
    return SimpleNamespace(catalog_snapshot={"profiles": [{"key": k} for k in keys]})


BLANK = dict(coa_basis_note=None, coa_method_text=None, coa_prep_text=None, coa_footnotes=None)


def test_text_of_the_ordered_hplc_profile_rides_the_wire(db_session):
    _profile(db_session, NATIVE, coa_basis_note=" Within 0.2 min ", coa_method_text="HPLC-UV",
             coa_prep_text=None,
             coa_footnotes=[{"label": "Identity method", "text": "Not a mass confirmation."}])
    doc = {}
    _add_page1_notes(db_session, _parent(NATIVE, "fentanyl"), doc)
    assert doc["page1_notes"] == {
        "basis_note": "Within 0.2 min", "method_text": "HPLC-UV", "prep_text": None,
        "footnotes": [{"label": "Identity method", "text": "Not a mass confirmation."}],
    }


def test_native_profile_wins_over_legacy(db_session):
    _profile(db_session, NATIVE, **{**BLANK, "coa_method_text": "native"})
    _profile(db_session, LEGACY, **{**BLANK, "coa_method_text": "legacy"})
    assert _page1_notes(db_session, _parent(LEGACY, NATIVE))["method_text"] == "native"
    assert _page1_notes(db_session, _parent(LEGACY))["method_text"] == "legacy"


def test_key_stays_off_the_wire_without_text_or_hplc(db_session):
    _profile(db_session, NATIVE, **{**BLANK, "coa_method_text": "  "})
    for parent in (_parent(NATIVE), _parent("fentanyl"), SimpleNamespace(catalog_snapshot=None)):
        doc = {}
        _add_page1_notes(db_session, parent, doc)
        assert doc == {}


def test_macros_never_print_as_typed(db_session):
    # Page 1 has no row to fill {lod} from: the macro resolves to nothing, the
    # same rule the footnotes already follow.
    _profile(db_session, NATIVE, coa_basis_note="{lod}", coa_method_text="HPLC-UV [LOD {lod}]",
             coa_prep_text=None, coa_footnotes=None)
    notes = _page1_notes(db_session, _parent(NATIVE))
    assert notes["method_text"] == "HPLC-UV" and notes["basis_note"] is None

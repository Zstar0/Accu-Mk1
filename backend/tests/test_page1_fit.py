"""The profile save refuses HPLC COA text that cannot fit page 1."""
from coa.page1_fit import MAX_LINES, page1_line_count

REAL = dict(
    basis_note="Retention time within \u00b10.2 min of the reference standard",
    method_text="HPLC-UV/Vis, retention time comparison against a reference standard",
    prep_text=None,
    footnotes=[{"label": "Identity method", "text": "Identity is determined by retention time "
                "conformity to a reference standard. It is not a mass confirmation."}])


def test_line_counts_match_coabuilder():
    # Expected values come from COABuilder's own layout() for the same text.
    assert page1_line_count(None, "word " * 200, None, None) == 7
    long_note = [{"label": "Identity method", "text": REAL["footnotes"][0]["text"] * 4}]
    assert page1_line_count(REAL["basis_note"], REAL["method_text"], None, long_note) == 5
    assert page1_line_count(**REAL) == 3
    assert page1_line_count(None, "  ", None, [{"label": "x", "text": " "}, 7]) == 0


def test_save_refuses_text_that_cannot_fit():
    import pytest
    from fastapi import HTTPException
    from main import _validate_page1_fit
    _validate_page1_fit("hplc-purity-identity", {"coa_method_text": "word " * 200})
    _validate_page1_fit("fentanyl", {"coa_method_text": "word " * 600})  # other profiles: no limit
    assert page1_line_count(None, "word " * 600, None, None) > MAX_LINES
    with pytest.raises(HTTPException) as e:
        _validate_page1_fit("hplc-purity-identity", {"coa_method_text": "word " * 600})
    assert e.value.status_code == 400 and "page 1" in e.value.detail

"""Save-time check that the HPLC profile's COA text fits page 1.

COABuilder (src/coabuilder_core/page1_notes.py) is the authority: it refuses a
certificate whose page-1 notes need more than MAX_LINES lines. That refusal
lands at Generate COA, for every HPLC sample, because the profile text is read
when the certificate is built. This mirrors its measurement so the profile
save refuses the same text first. If COABuilder's panel geometry changes,
change the numbers here to match; COABuilder still has the last word.

Widths are Helvetica / Helvetica-Bold advance widths (1/1000 em) for code
points 32 to 255, exported from reportlab so no PDF library is needed here.
"""
from coa.text_macros import resolve

_REGULAR = (
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 761,
    761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761,
    761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761,
    278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
    400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611,
    667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
    722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
    556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500,
)
_BOLD = (
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
    975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
    333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
    611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 761,
    761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761,
    761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761, 761,
    278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333,
    400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611,
    722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
    722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
    556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278,
    611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556,
)

_OTHER = 1000  # ponytail: any character past 255 counts as the widest glyph, so the check errs toward refusing
SIZE = 7.0
TEXT_W = 580.0 - 2 * 10.0   # panel width minus side padding
LABEL_GAP = 6.0
MAX_LINES = 8               # (712 - 190 - 3 - 422 - 2*7) // 9.5 in COABuilder


def _width(text: str, table) -> float:
    return sum(table[ord(ch) - 32] if 32 <= ord(ch) <= 255 else _OTHER for ch in text) * SIZE / 1000


def _wrap_count(text: str, width: float) -> int:
    lines, cur = 0, ""
    for word in text.split():
        trial = (cur + " " + word).strip()
        if cur and _width(trial, _REGULAR) > width:
            lines += 1
            cur = word
        else:
            cur = trial
    return lines + (1 if cur else 0)


def page1_line_count(basis_note, method_text, prep_text, footnotes) -> int:
    """Lines the four fields take on page 1, as COABuilder lays them out."""
    pairs = []
    for label, raw in (("Method:", method_text), ("Sample Prep:", prep_text), ("Basis:", basis_note)):
        text = " ".join((resolve(raw, {}) or "").split()) if isinstance(raw, str) else ""
        if text:
            pairs.append((label, text))
    for note in footnotes if isinstance(footnotes, list) else []:
        if not (isinstance(note, dict) and isinstance(note.get("text"), str)):
            continue
        text = " ".join((resolve(note["text"], {}) or "").split())
        if not text:
            continue
        label = " ".join(str(note.get("label") or "").split())
        if label and not label.endswith(":"):
            label += ":"
        pairs.append((label, text))
    if not pairs:
        return 0
    indent = max(_width(label, _BOLD) for label, _ in pairs) + LABEL_GAP
    return sum(_wrap_count(text, TEXT_W - indent) for _, text in pairs)

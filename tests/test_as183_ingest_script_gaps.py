# ruff: noqa: RUF001, RUF002  (Hebrew test strings are intended)
"""AS-183/AS-185: PDF ingest must keep Hebrew/Latin-digit word boundaries ("הנקודהA" -> "הנקודה A").

Pure-function tests on scripts/ingest_learning_db.py with fake PyMuPDF pages: no PDFs, no
network, no DB. Plain asserts, so pytest collects them, and `python3 <this file>` runs them
too (pytest is not available offline on the box).
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location(
    "ingest_learning_db_as183", _ROOT / "scripts" / "ingest_learning_db.py"
)
m = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = m
_spec.loader.exec_module(m)

SP, HY = m._SEP_SPACE, m._SEP_HYPHEN


def _chars(text, x0=0.0, step=5.0, gap=0.0):
    """[(c, bbox)] laid out left to right, `gap` points between glyphs."""
    out, x = [], x0
    for c in text:
        out.append((c, (x, 0.0, x + step, 10.0)))
        x += step + gap
    return out


class _FakePage:
    def __init__(self, lines, plain=None):
        self._lines = lines  # [[(text, gap_pt)]] one inner list per line = its spans
        self._plain = plain

    def _rawdict_lines(self):
        return [
            {
                "spans": [
                    {"size": 10.0, "chars": [{"c": c, "bbox": b} for c, b in _chars(t, gap=g)]}
                    for t, g in ln
                ]
            }
            for ln in self._lines
        ]

    def get_text(self, kind="text"):
        if kind == "rawdict":
            return {"blocks": [{"type": 0, "lines": self._rawdict_lines()}]}
        if self._plain is not None:
            return self._plain
        return "\n".join("".join(t for t, _ in ln) for ln in self._lines) + "\n"


def test_script_gap_space_hyphen_and_none():
    assert m._script_gap("הנקודה", "A") == SP
    assert m._script_gap("A", "היא") == SP
    assert m._script_gap("גדול ב", "4") == HY  # prefix inside prose -> "ב-4"
    assert m._script_gap('ס"מ', "AB") == SP  # end of a unit, not a prefix
    assert m._script_gap(".ב", "3") == SP  # item label "ב." + answer
    assert m._script_gap("בנקודה", "\U0001d465") == SP  # math italic x
    for left, right in [("x", "y"), ("של ", "A"), ("ב-", "4"), ("$", "x"), ("", "A"), ("א", "")]:
        assert m._script_gap(left, right) == "", (left, right)


def test_join_line_span_seam_and_glyph_gap():
    # Span seam (Hebrew font span butted against a Latin span): always separated.
    line = [(_chars("הנקודה"), 10.0), (_chars("A"), 10.0)]
    assert m._real_text(m._join_line(line)) == "הנקודה A"
    # In-span seam with a visible gap (>= 0.1 em): separated.
    assert m._real_text(m._join_line([(_chars("שלf", gap=2.0), 10.0)])) == "של f"
    # In-span seam with no gap: a real tight token, untouched.
    for tok in ("יא1", '6ס"מ', "ב1"):
        assert m._join_line([(_chars(tok), 10.0)]) == tok


def test_marks_never_leak_and_legacy_is_old_text():
    s = "13" + SP + 'ס"מ ' + "ב" + HY + "4"
    assert m._real_text(s) == '13 ס"מ ב-4'
    assert m._legacy_text(s) == '13ס"מ ב4'
    for out in (m._real_text(s),):
        assert SP not in out and HY not in out


def test_page_rebuild_equals_plain_without_marks():
    page = _FakePage([[("הנקודה", 0.0), ("A", 0.0)], [("abc", 0.0)]])
    got = m._page_text_with_script_gaps(page)
    assert m._legacy_text(got) == page.get_text("text")
    assert m._real_text(got) == "הנקודה A\nabc\n"


def test_page_whitespace_only_drift_is_aligned():
    # get_text("text") sometimes joins two rawdict lines with a space or drops a blank line.
    lines = [[("מקבילים", 0.0)], [("ישרA", 3.0)]]
    page = _FakePage(lines, plain="מקבילים ישרA\n")
    assert m._real_text(m._page_text_with_script_gaps(page)) == "מקבילים ישר A\n"


def test_page_non_whitespace_drift_falls_back_to_plain():
    page = _FakePage([[("הנקודה", 0.0), ("A", 0.0)]], plain="something else\n")
    assert m._page_text_with_script_gaps(page) == "something else\n"


def test_restored_space_does_not_create_headings_or_change_sizes():
    body = ("טקסט רגיל בשורה ארוכה מספיק כדי להיות גוף הפרק. " * 6).strip()
    legacy_pages = [(1, "פרק 1: מבוא\n" + body + '\n13ס"מ\n' + body)]
    marked_pages = [(1, "פרק 1: מבוא\n" + body + "\n13" + SP + 'ס"מ\n' + body)]
    old = m._split_chapters(legacy_pages)
    new = m._split_chapters(marked_pages)
    assert [c["title"] for c in old] == [c["title"] for c in new]
    assert len(old) == len(new) == 1
    assert '13 ס"מ' in new[0]["body_md"] and '13ס"מ' in old[0]["body_md"]
    assert all(SP not in c["body_md"] and HY not in c["body_md"] for c in new)


def test_markdown_math_decision_uses_legacy_line():
    text = "x" + SP + "=" + SP + "2y" + SP + "+" + SP + "1"
    new = m._real_text(m._text_to_markdown(text))
    old = m._text_to_markdown(m._legacy_text(text))
    assert new.count("$$") == old.count("$$")


# ---- AS-185: run-togethers the AS-183 glyph-gap rule left joined ------------------------------


def test_tight_word_seam_splits_whole_words_only():
    assert m._tight_word_seam("מוטות 3", "מאונכים ו-4")  # digit then a 7-letter word
    assert m._tight_word_seam("את הספרה", "6")  # 5-letter word then digit
    for left, right in [("בכיתה יא", "1"), ("י", "5"), ("מועד א", "6"), ("6", 'ס"מ'), ("ב", "1.")]:
        assert not m._tight_word_seam(left, right), (left, right)
    assert not m._tight_word_seam("abc", "1") and not m._tight_word_seam("", "1")


def test_join_line_touching_word_splits_genuine_tight_forms_stay():
    assert m._real_text(m._join_line([(_chars("3מאונכים"), 10.0)])) == "3 מאונכים"
    assert m._real_text(m._join_line([(_chars("הספרה6"), 10.0)])) == "הספרה 6"
    for tok in ("יא1", "י5", '6ס"מ', "ב1", "א6", "5ב", "שמ1"):
        assert m._join_line([(_chars(tok), 10.0)]) == tok, tok


def test_page_line_join_by_plain_text_gets_boundary():
    # get_text("text") drops the break between two rawdict lines: "21:00\nשעה" -> "21:00שעה".
    page = _FakePage([[("21:00", 0.0)], [("שעה", 0.0)]], plain="21:00שעה\n")
    assert m._real_text(m._page_text_with_script_gaps(page)) == "21:00 שעה\n"
    page = _FakePage([[("4) ג", 0.0)], [("5) ג", 0.0)]], plain="4) ג5) ג\n")
    assert m._real_text(m._page_text_with_script_gaps(page)) == "4) ג 5) ג\n"
    # A dropped break between two Hebrew words is not a script seam: left as plain had it.
    page = _FakePage([[("מקבילים", 0.0)], [("נחתכים", 0.0)]], plain="מקביליםנחתכים\n")
    assert m._page_text_with_script_gaps(page) == "מקביליםנחתכים\n"


if __name__ == "__main__":
    failed = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"PASS {name}")
            except Exception as exc:
                failed += 1
                print(f"FAIL {name}: {exc!r}")
    print(f"{'FAILED' if failed else 'OK'} failed={failed}")
    sys.exit(1 if failed else 0)

"""AS-151: submit_quiz's concept_mastery upsert wrote updated_at, which alembic 0010's
concept_mastery does not have (42703 on alembic-created databases). Every column the write
names must exist in alembic 0010 (the bootstrap DDL has all of them too, AS-150 parity test)."""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
REPO = ROOT / "services/learning_path/learning_path_service/stores/quiz_repository.py"
ALEMBIC = ROOT / "infra/alembic/versions/0010_learner_model.py"


def _alembic_columns() -> set[str]:
    body = re.search(
        r"CREATE TABLE IF NOT EXISTS concept_mastery \((.*?)\n\s*\)", ALEMBIC.read_text(), re.S
    ).group(1)
    cols = {m.group(1) for m in re.finditer(r"^\s*(\w+)\s+[A-Z]", body, re.M)}
    return cols - {"UNIQUE"}


def _written_columns(stmt: str) -> list[str]:
    ins = re.search(r"INSERT INTO concept_mastery \(([^)]*)\)", stmt).group(1).split(",")
    upd = re.search(r"DO UPDATE SET (.*)$", stmt, re.S)
    targets = re.findall(r"(?:^|,)\s*(\w+)\s*=", upd.group(1)) if upd else []
    return [c.strip() for c in ins] + targets


def test_submit_quiz_mastery_write_uses_only_alembic_columns() -> None:
    stmts = [
        " ".join(s.split())
        for s in re.findall(r'"""(\s*INSERT INTO concept_mastery.*?)"""', REPO.read_text(), re.S)
    ]
    assert len(stmts) == 1
    cols = _alembic_columns()
    assert "updated_at" not in cols
    written = _written_columns(stmts[0])
    assert {"learner_id", "concept_id", "score"} <= set(written)
    assert [c for c in written if c not in cols] == []

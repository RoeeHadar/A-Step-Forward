"""The repair, rehearsed on a database in the shape the live one had on Dec 30, 2026.

The shape is every migration's result minus what "Check live schema" reported missing.
The real repair script and the real migrations then run against it.
"""

from __future__ import annotations

import os
import subprocess
import sys
from collections.abc import AsyncIterator
from pathlib import Path
from urllib.parse import urlparse

import asyncpg
import pytest
from test_check_live_schema import check

ROOT = Path(__file__).resolve().parents[1]
REFERENCE, LIVE = "asf_repair_reference", "asf_repair_live"

# What the live check reported, applied to a fully migrated database.
AS_LIVE = """
DROP TABLE bagrut_exams, bookings, concept_explanations, content_ingest_status,
  content_sections, external_resources, kg_edges, memory_events, weekly_quizzes;
ALTER TABLE lesson_skill_atoms DROP CONSTRAINT lesson_skill_atoms_pkey,
  DROP CONSTRAINT lesson_skill_atoms_skill_atom_fkey;
ALTER TABLE skill_atoms DROP parent_atom, DROP display_en, DROP display_he, DROP description,
  ALTER created_at DROP NOT NULL;
ALTER TABLE lesson_skill_atoms ADD PRIMARY KEY (lesson_id, skill_atom),
  ADD FOREIGN KEY (skill_atom) REFERENCES skill_atoms(id);
ALTER TABLE lesson_questions DROP CONSTRAINT lesson_questions_lesson_id_ord_key;
ALTER TABLE concept_mastery ALTER score TYPE numeric(4,3), ALTER last_activity DROP DEFAULT;
ALTER TABLE skill_practice ALTER last_practiced DROP DEFAULT,
  ADD id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
DROP INDEX ix_lan_learner_agent_importance, ix_lesson_skill_atoms_lesson,
  ix_lesson_skill_atoms_atom, ix_skill_atoms_subject, ix_skill_practice_learner;
DELETE FROM alembic_version;
INSERT INTO alembic_version VALUES ('0002'), ('0002_curriculum'), ('0003_gateway'),
  ('0004_curriculum'), ('0005_kg_chunks'), ('0006_kg_chunks_384'), ('0013_lessons'),
  ('0014_concept_mastery'), ('0015_skill_practice'), ('0016_adaptive_levels'),
  ('0019_test_attempts'), ('0020_weekly_quiz_rotation');
"""
LESSON = "00000000-0000-0000-0000-000000000001"
ROWS = f"""
INSERT INTO lessons (id, concept_id, subject, level, title_en, title_he, summary_en, summary_he,
                     sections, agent_hints)
VALUES ('{LESSON}', 'integration', 'math', 'hs', 'a', 'b', 'c', 'd', '[]', '{{}}');
INSERT INTO lesson_questions (lesson_id, ord, kind, difficulty, stem_en, stem_he,
                              explanation_en, explanation_he)
SELECT '{LESSON}', g, 'mcq', 'easy', 'q', 'q', 'e', 'e' FROM generate_series(1, 3) g;
INSERT INTO skill_atoms (id, subject, created_at) VALUES ('atom', 'math', NULL);
INSERT INTO lesson_skill_atoms (lesson_id, skill_atom, role) VALUES ('{LESSON}', 'atom', 'teaches');
INSERT INTO concept_mastery (learner_id, concept_id, score) VALUES ('x', 'integration', 0.875);
INSERT INTO diagnostic_items (topic, subject, difficulty, bloom_level, stem, options,
                              source_concept, points_levels)
VALUES ('integration', 'math', 5, 'apply', 's', '{{}}', 'integration', ARRAY['4pt', '5pt']);
"""
KEPT = """
SELECT (SELECT count(*) FROM lessons), (SELECT count(*) FROM lesson_questions),
       (SELECT count(*) FROM lesson_skill_atoms), (SELECT count(*) FROM skill_atoms),
       (SELECT score::float FROM concept_mastery),
       (SELECT points_levels FROM diagnostic_items)
"""


def run(url: str, *command: str) -> subprocess.CompletedProcess[str]:
    env = {**os.environ, "DATABASE_URL": url}
    return subprocess.run(
        [sys.executable, *command], cwd=ROOT, env=env, capture_output=True, text=True, timeout=120
    )


def upgrade(url: str) -> subprocess.CompletedProcess[str]:
    return run(url, "-m", "alembic", "-c", "infra/alembic.ini", "upgrade", "head")


def repair(url: str, action: str) -> subprocess.CompletedProcess[str]:
    return run(url, "infra/repair_update_history.py", action)


async def sql(url: str, text: str) -> list[asyncpg.Record]:
    conn = await asyncpg.connect(url)
    try:
        if text.lstrip().startswith("SELECT"):
            return list(await conn.fetch(text))
        await conn.execute(text)
        return []
    finally:
        await conn.close()


async def history(url: str) -> list[str]:
    rows = await sql(url, "SELECT version_num FROM alembic_version ORDER BY 1")
    return [r["version_num"] for r in rows]


@pytest.fixture
async def urls() -> AsyncIterator[tuple[str, str]]:
    """A fully migrated database, and one in the live shape with rows in it."""
    base = os.environ.get("DATABASE_URL", "").replace("+asyncpg", "")
    if not base:
        if os.environ.get("CI"):
            pytest.fail("DATABASE_URL must be set in CI")
        pytest.skip("needs DATABASE_URL")
    parsed = urlparse(base)
    if parsed.hostname not in ("localhost", "127.0.0.1"):
        pytest.fail("this test makes and drops databases; run it on a local Postgres only")
    reference = parsed._replace(path=f"/{REFERENCE}").geturl()
    live = parsed._replace(path=f"/{LIVE}").geturl()
    for name in (LIVE, REFERENCE):
        await sql(base, f"DROP DATABASE IF EXISTS {name}")
    await sql(base, f"CREATE DATABASE {REFERENCE}")
    try:
        done = upgrade(reference)
        assert done.returncode == 0, done.stderr
        await sql(base, f"CREATE DATABASE {LIVE} TEMPLATE {REFERENCE}")
        await sql(live, AS_LIVE)
        await sql(live, ROWS)
        yield reference, live
    finally:
        for name in (LIVE, REFERENCE):
            await sql(base, f"DROP DATABASE IF EXISTS {name}")


async def test_repair_brings_live_level_and_keeps_every_row(urls: tuple[str, str]) -> None:
    reference, live = urls
    before = await sql(live, KEPT)
    broken = upgrade(live)
    assert broken.returncode == 255, "the failure every Migrate Neon run shows since July 11"

    preview = repair(live, "preview")
    assert preview.returncode == 0 and "Ready" in preview.stdout, preview.stderr
    assert len(await history(live)) == 12, "a preview changes nothing"

    assert repair(live, "repair").returncode == 0
    fixed = upgrade(live)
    assert fixed.returncode == 0, fixed.stderr

    want, have = await check.read(reference), await check.read(live)
    assert have.versions == want.versions
    # Live's own skill_practice.id and its key are harmless and stay.
    assert have.columns["skill_practice"].pop("id")
    have.indexes["skill_practice"].remove((True, "btree (id)"))
    assert have.columns == want.columns
    assert have.indexes == want.indexes
    assert have.rules == want.rules
    assert await sql(live, KEPT) == before


async def test_undo_puts_the_old_history_back(urls: tuple[str, str]) -> None:
    live = urls[1]
    old = await history(live)
    assert repair(live, "repair").returncode == 0
    assert await history(live) == ["0024_kg_chunks_rag"]
    assert repair(live, "undo").returncode == 0
    assert await history(live) == old


@pytest.mark.parametrize(
    "surprise",
    [
        "INSERT INTO alembic_version VALUES ('0017_someone_else')",
        "UPDATE lesson_questions SET ord = 1 WHERE ord = 2",
    ],
)
async def test_repair_refuses_anything_unexpected(urls: tuple[str, str], surprise: str) -> None:
    live = urls[1]
    await sql(live, surprise)
    old = await history(live)
    for action in ("preview", "repair"):
        done = repair(live, action)
        assert done.returncode == 1 and "othing was changed" in done.stderr
    assert await history(live) == old

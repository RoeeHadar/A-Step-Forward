"""Runs the site's own grading statements against a real Postgres.

Slots: one is taken before a grading call and given back after it. A call that
the host stops midway never gives its slot back, so the statements must recover it.
Mastery: a test graded late must not replace what the learner earned since.
"""

from __future__ import annotations

import os
import re
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import asyncpg
import pytest

LIB = Path(__file__).resolve().parents[1] / "apps/web/src/lib"
CAP = 3


def statement(start: str, file: str = "assessment-grading.ts") -> str:
    """The one SQL template in the file that begins with `start`, with $1, $2, ... parameters."""
    text = (LIB / file).read_text(encoding="utf-8")
    found: list[str] = [
        t for t in re.findall(r"sql`([^`]*)`", text) if " ".join(t.split()).startswith(start)
    ]
    assert len(found) == 1, f"expected one statement starting {start!r}, found {len(found)}"
    sql = found[0].replace("${MAX_CONCURRENT_GRADES}", str(CAP))
    for n in range(1, sql.count("${") + 1):
        sql = re.sub(r"\$\{[^}]*\}", f"${n}", sql, count=1)
    return sql


@pytest.fixture
async def db() -> AsyncIterator[asyncpg.Connection]:
    url = os.environ.get("DATABASE_URL", "")
    if not url:
        if os.environ.get("CI"):
            pytest.fail("DATABASE_URL must be set in CI")
        pytest.skip("needs DATABASE_URL")
    conn = await asyncpg.connect(url.replace("+asyncpg", ""))
    try:
        create = statement("CREATE TABLE IF NOT EXISTS grading_slots")
        await conn.execute(create.replace("CREATE TABLE", "CREATE TEMP TABLE"))
        await conn.execute(statement("INSERT INTO grading_slots"))
        yield conn
    finally:
        await conn.close()


async def take(db: asyncpg.Connection) -> bool:
    return bool(await db.fetch(statement("UPDATE grading_slots SET active = CASE")))


async def idle_for(db: asyncpg.Connection, seconds: int) -> None:
    """Pretend the last take or give-back happened `seconds` ago."""
    await db.execute(
        "UPDATE grading_slots SET updated_at = NOW() - make_interval(secs => $1)", float(seconds)
    )


async def active(db: asyncpg.Connection) -> int:
    return int(await db.fetchval("SELECT active FROM grading_slots WHERE id = 'global'"))


async def test_cap_holds_while_calls_may_still_be_running(db: asyncpg.Connection) -> None:
    assert [await take(db) for _ in range(CAP + 1)] == [True] * CAP + [False]
    # A grading call can run for 60 seconds, so its slot is still in use here.
    await idle_for(db, 61)
    assert not await take(db)
    assert await active(db) == CAP


async def test_slots_left_by_stopped_calls_come_back(db: asyncpg.Connection) -> None:
    for _ in range(CAP):
        assert await take(db)
    await idle_for(db, 121)
    assert await take(db)
    assert await active(db) == 1
    # The full cap is back, not just one slot.
    assert [await take(db) for _ in range(CAP)] == [True] * (CAP - 1) + [False]


async def test_give_back_frees_one_slot_and_never_goes_below_zero(db: asyncpg.Connection) -> None:
    give_back = statement("UPDATE grading_slots SET active = GREATEST")
    await take(db)
    await take(db)
    await db.execute(give_back)
    assert await active(db) == 1
    await db.execute(give_back)
    await db.execute(give_back)
    assert await active(db) == 0


NOW = datetime(2026, 12, 29, 12, tzinfo=UTC)
TAKEN = NOW - timedelta(days=2)


async def save_mastery(
    db: asyncpg.Connection, last_activity: datetime | None, taken_at: datetime | None
) -> asyncpg.Record:
    """Stored mastery is 0.9; the graded test says 0.1. Returns what is stored after."""
    await db.execute(
        "CREATE TEMP TABLE concept_mastery (learner_id TEXT, concept_id TEXT,"
        " score DOUBLE PRECISION, data_points INT, last_activity TIMESTAMPTZ,"
        " created_at TIMESTAMPTZ, PRIMARY KEY (learner_id, concept_id))"
    )
    await db.execute(
        "INSERT INTO concept_mastery VALUES ('l1', 'limits', 0.9, 4, $1, $2)", last_activity, NOW
    )
    save = statement("INSERT INTO concept_mastery", "weekly-quiz.ts")
    await db.execute(save, "l1", "limits", 0.1, taken_at, taken_at, taken_at)
    return await db.fetchrow("SELECT score, last_activity FROM concept_mastery")


async def test_late_grade_keeps_mastery_earned_since(db: asyncpg.Connection) -> None:
    newer = TAKEN + timedelta(hours=1)
    assert tuple(await save_mastery(db, newer, TAKEN)) == (0.9, newer)


async def test_late_grade_replaces_older_mastery_as_of_the_test(db: asyncpg.Connection) -> None:
    older = TAKEN - timedelta(hours=1)
    assert tuple(await save_mastery(db, older, TAKEN)) == (0.1, TAKEN)


async def test_grade_from_the_open_tab_always_counts_as_now(db: asyncpg.Connection) -> None:
    score, last_activity = await save_mastery(db, NOW, None)
    assert score == 0.1
    assert abs(last_activity - await db.fetchval("SELECT NOW()")) < timedelta(minutes=1)


async def test_only_the_learners_own_active_week_completes_once(db: asyncpg.Connection) -> None:
    await db.execute("CREATE TEMP TABLE learning_plans (id UUID, learner_id TEXT)")
    await db.execute(
        "CREATE TEMP TABLE plan_weeks (id INT, plan_id UUID, week_number INT, status TEXT)"
    )
    plan = "00000000-0000-0000-0000-000000000001"
    await db.execute("INSERT INTO learning_plans VALUES ($1::text::uuid, 'l1')", plan)
    await db.execute(
        "INSERT INTO plan_weeks VALUES (1, $1::text::uuid, 3, 'active'),"
        " (2, $1::text::uuid, 4, 'upcoming')",
        plan,
    )
    complete = statement("UPDATE plan_weeks pw", "weekly-quiz.ts")
    assert await db.fetch(complete, plan, "someone-else", 3) == []
    assert await db.fetch(complete, plan, "l1", 4) == []
    assert len(await db.fetch(complete, plan, "l1", 3)) == 1
    assert await db.fetch(complete, plan, "l1", 3) == []

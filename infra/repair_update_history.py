"""One-time repair of the live database's update history (alembic_version).

The live table holds twelve names, four of which no migration has, so Alembic
refuses to start. This replaces them with 0024_kg_chunks_rag; what the live
database still lacks is then made by 0025_catch_up_live.

    preview   read only: says whether the history is the one we expect, and whether
              the rows fit the keys that 0025 adds
    repair    replaces the twelve names, only if they are exactly the expected ones
    undo      puts the twelve names back, only if the history is 0024 or 0025

    DATABASE_URL=... uv run python infra/repair_update_history.py preview
"""

from __future__ import annotations

import asyncio
import os
import re
import sys
from urllib.parse import urlsplit

import asyncpg

BEFORE = [
    "0002",
    "0002_curriculum",
    "0003_gateway",
    "0004_curriculum",
    "0005_kg_chunks",
    "0006_kg_chunks_384",
    "0013_lessons",
    "0014_concept_mastery",
    "0015_skill_practice",
    "0016_adaptive_levels",
    "0019_test_attempts",
    "0020_weekly_quiz_rotation",
]
AFTER = "0024_kg_chunks_rag"
UNDOABLE = ([AFTER], ["0025_catch_up_live"])

REPEATS = """
SELECT count(*) FROM (
    SELECT 1 FROM lesson_questions GROUP BY lesson_id, ord HAVING count(*) > 1) x
"""


async def run(conn: asyncpg.Connection, action: str) -> str:
    async with conn.transaction(readonly=action == "preview"):
        if action != "preview":
            await conn.execute("LOCK TABLE alembic_version IN ACCESS EXCLUSIVE MODE")
        rows = await conn.fetch("SELECT version_num FROM alembic_version ORDER BY 1")
        now = [r["version_num"] for r in rows]
        if action == "undo":
            if now not in UNDOABLE:
                sys.exit(f"Not undone: the history is {now}")
            wanted = BEFORE
        else:
            if now != BEFORE:
                sys.exit(f"Not the expected history, so nothing was changed: {now}")
            repeats = await conn.fetchval(REPEATS)
            if repeats:
                sys.exit(f"Nothing was changed: {repeats} places in lessons hold two questions")
            if action == "preview":
                return "Ready: the history is the expected one and the rows fit the new keys."
            wanted = [AFTER]
        await conn.execute("DELETE FROM alembic_version")
        await conn.executemany(
            "INSERT INTO alembic_version (version_num) VALUES ($1)", [(v,) for v in wanted]
        )
        return f"The history was {now} and is now {wanted}"


async def main() -> None:
    url = os.environ.get("DATABASE_URL", "")
    if len(sys.argv) != 2 or sys.argv[1] not in ("preview", "repair", "undo") or not url:
        sys.exit("Set DATABASE_URL and give one of: preview, repair, undo")
    try:
        parsed = urlsplit(url.replace("+asyncpg", ""))
        conn = await asyncpg.connect(
            parsed._replace(query="").geturl(),
            ssl=True if re.search(r"sslmode=(require|verify)", parsed.query) else None,
            statement_cache_size=0,
            timeout=30,
            command_timeout=30,
        )
    except Exception as err:
        # Not the message: for a malformed address it can quote part of the password.
        sys.exit(f"Could not connect: {type(err).__name__}")
    try:
        print(await run(conn, sys.argv[1]))
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(main())

"""The live-database check, run against two real databases that differ in known ways."""

from __future__ import annotations

import importlib.util
import os
import sys
from collections.abc import AsyncIterator
from pathlib import Path
from types import ModuleType
from urllib.parse import urlparse

import asyncpg
import pytest

ROOT = Path(__file__).resolve().parents[1]
REFERENCE, LIVE = "asf_schema_reference", "asf_schema_live"


def load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("check", ROOT / "infra/check_live_schema.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules["check"] = module
    spec.loader.exec_module(module)
    return module


check = load()


@pytest.fixture
async def urls() -> AsyncIterator[tuple[str, str]]:
    base = os.environ.get("DATABASE_URL", "").replace("+asyncpg", "")
    if not base:
        if os.environ.get("CI"):
            pytest.fail("DATABASE_URL must be set in CI")
        pytest.skip("needs DATABASE_URL")
    if urlparse(base).hostname not in ("localhost", "127.0.0.1"):
        pytest.fail("this test makes and drops databases; run it on a local Postgres only")
    admin = await asyncpg.connect(base)
    for name in (REFERENCE, LIVE):
        await admin.execute(f"DROP DATABASE IF EXISTS {name}")
        await admin.execute(f"CREATE DATABASE {name}")
    try:
        parsed = urlparse(base)
        yield (
            parsed._replace(path=f"/{REFERENCE}").geturl(),
            parsed._replace(path=f"/{LIVE}").geturl(),
        )
    finally:
        for name in (REFERENCE, LIVE):
            await admin.execute(f"DROP DATABASE {name}")
        await admin.close()


async def fill(url: str, sql: str) -> None:
    conn = await asyncpg.connect(url)
    await conn.execute(sql)
    await conn.close()


def section(text: str, title: str) -> list[str]:
    body = text.split(f"## {title}", 1)[1].split("\n## ", 1)[0]
    return [line for line in body.splitlines() if line.startswith("- ")]


async def test_names_every_difference(urls: tuple[str, str]) -> None:
    await fill(
        urls[0],
        """CREATE TABLE quiz (id int PRIMARY KEY, learner text, score numeric(5,4),
                              UNIQUE (learner));
        CREATE INDEX ON quiz (score); CREATE TABLE edges (src text);""",
    )
    await fill(
        urls[1],
        """CREATE TABLE quiz (id int PRIMARY KEY, score numeric(4,3), week text NOT NULL,
                              made_at timestamptz NOT NULL DEFAULT now());
        CREATE TABLE extra (a int);
        CREATE TABLE alembic_version (version_num text);
        INSERT INTO alembic_version VALUES ('0013_lessons'), ('0014_concept_mastery');""",
    )
    text = check.report(await check.read(urls[0]), await check.read(urls[1]), check.known_updates())

    assert section(text, "Update history") == [
        "- `0013_lessons`",
        "- `0014_concept_mastery` (NOT an update in this repo)",
    ]
    assert section(text, "Missing tables") == ["- `edges`: src text"]
    assert section(text, "Missing columns") == ["- `quiz.learner` text"]
    assert section(text, "Columns of another type") == [
        "- `quiz.score`: live numeric(4,3), expected numeric(5,4)"
    ]
    assert section(text, "Extra live columns") == ["- `quiz.week`"]
    assert section(text, "Missing unique keys") == ["- `quiz` btree (learner)"]
    assert section(text, "Missing plain indexes") == ["- `quiz` btree (score)"]
    assert any("`extra`" in line for line in section(text, "Live tables"))


async def test_names_lost_rules_on_shared_columns(urls: tuple[str, str]) -> None:
    await fill(
        urls[0],
        """CREATE TABLE a (id int PRIMARY KEY);
        CREATE TABLE b (a_id int REFERENCES a(id), kind text NOT NULL DEFAULT 'x',
                        note text DEFAULT 'n',
                        CHECK (kind <> ''));""",
    )
    await fill(
        urls[1],
        """CREATE TABLE a (id int PRIMARY KEY);
        CREATE TABLE b (a_id int, kind text NOT NULL, note text NOT NULL,
                        UNIQUE (note), CHECK (a_id > 5));
        CREATE TABLE alembic_version (version_num text);""",
    )
    text = check.report(await check.read(urls[0]), await check.read(urls[1]), check.known_updates())
    assert section(text, "Update history") == ["- the alembic_version table is empty"]
    assert section(text, "Columns with another") == [
        "- `b.kind`: live has no default",
        "- `b.note`: live must be filled in, expected the opposite",
        "- `b.note`: live has no default",
    ]
    assert section(text, "Missing links") == [
        "- `b` CHECK ((kind <> ''::text))",
        "- `b` FOREIGN KEY (a_id) REFERENCES a(id)",
    ]
    assert section(text, "Extra live keys") == ["- `b` CHECK ((a_id > 5))", "- `b` btree (note)"]


async def test_names_a_lost_default_on_a_column_that_may_be_empty(urls: tuple[str, str]) -> None:
    await fill(urls[0], "CREATE TABLE a (made_at timestamptz DEFAULT now())")
    await fill(urls[1], "CREATE TABLE a (made_at timestamptz)")
    text = check.report(await check.read(urls[0]), await check.read(urls[1]), check.known_updates())
    assert section(text, "Columns with another") == ["- `a.made_at`: live has no default"]


async def test_reads_an_address_with_neon_options(urls: tuple[str, str]) -> None:
    await fill(urls[1], "CREATE TABLE quiz (id int)")
    found = await check.read(urls[1] + "?sslmode=disable&channel_binding=require")
    assert list(found.columns) == ["quiz"]


async def test_a_failure_never_prints_the_address(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bad = "postgresql://user:part:s3cr/t@localhost/db"
    monkeypatch.setenv("REFERENCE_URL", bad)
    monkeypatch.setenv("LIVE_URL", bad)
    with pytest.raises(SystemExit) as stop:
        await check.main()
    assert "s3cr" not in str(stop.value) and "Could not read" in str(stop.value)


async def test_equal_databases_show_nothing_missing(urls: tuple[str, str]) -> None:
    for url in urls:
        await fill(url, "CREATE TABLE quiz (id int PRIMARY KEY, learner text UNIQUE)")
    text = check.report(await check.read(urls[0]), await check.read(urls[1]), check.known_updates())
    for title in ("Missing tables", "Missing columns", "Columns of another", "Missing unique"):
        assert section(text, title) == ["- none"]


async def test_cannot_write(urls: tuple[str, str], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(check, "ROWS", "CREATE TABLE oops (a int)")
    with pytest.raises(asyncpg.ReadOnlySQLTransactionError):
        await check.read(urls[1])

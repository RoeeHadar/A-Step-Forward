"""Read-only: which database updates does the live database lack?

Compares the live database with a reference one that every migration in
infra/alembic was just applied to, and prints Markdown. It opens one READ ONLY
transaction, reads only Postgres's own catalog (table, column, key and rule
names, and its row estimates) and the alembic_version table, and never a learner's row.

    REFERENCE_URL=... LIVE_URL=... uv run python infra/check_live_schema.py
"""

from __future__ import annotations

import asyncio
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

import asyncpg

VERSIONS = Path(__file__).parent / "alembic" / "versions"

COLUMNS = """
SELECT c.relname AS tab, a.attname AS col, format_type(a.atttypid, a.atttypmod) AS type,
       a.attnotnull AS required,
       a.attnotnull AND NOT a.atthasdef AND a.attidentity = '' AS must_be_given,
       a.atthasdef OR a.attidentity <> '' AS filled
FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
  AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY c.relname, a.attnum
"""
INDEXES = """
SELECT t.relname AS tab, i.indisunique AS uniq,
       regexp_replace(pg_get_indexdef(i.indexrelid), '^.* USING ', '') AS keys
FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid
WHERE t.relnamespace = 'public'::regnamespace AND i.indisvalid
ORDER BY 1, 3
"""
RULES = """
SELECT t.relname AS tab, pg_get_constraintdef(k.oid) AS rule
FROM pg_constraint k JOIN pg_class t ON t.oid = k.conrelid
WHERE t.relnamespace = 'public'::regnamespace AND k.contype IN ('f', 'c')
"""
ROWS = """
SELECT relname AS tab, reltuples::bigint AS n FROM pg_class
WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')
"""


@dataclass
class Schema:
    columns: dict[str, dict[str, tuple[str, bool, bool, bool]]] = field(default_factory=dict)
    indexes: dict[str, set[tuple[bool, str]]] = field(default_factory=dict)
    rules: dict[str, set[str]] = field(default_factory=dict)
    rows: dict[str, int] = field(default_factory=dict)
    versions: list[str] | None = None


async def read(url: str) -> Schema:
    # No statement cache: Neon's pooled address does not keep prepared statements.
    # Neon's address carries options asyncpg does not know, so only sslmode is kept.
    parsed = urlsplit(url.replace("+asyncpg", ""))
    secure = re.search(r"sslmode=(require|verify)", parsed.query) is not None
    conn = await asyncpg.connect(
        parsed._replace(query="").geturl(),
        ssl=True if secure else None,
        statement_cache_size=0,
        timeout=30,
        command_timeout=30,
    )
    try:
        async with conn.transaction(readonly=True):
            found = Schema()
            for r in await conn.fetch(COLUMNS):
                found.columns.setdefault(r["tab"], {})[r["col"]] = (
                    r["type"],
                    r["required"],
                    r["must_be_given"],
                    r["filled"],
                )
            for r in await conn.fetch(INDEXES):
                found.indexes.setdefault(r["tab"], set()).add((r["uniq"], r["keys"]))
            for r in await conn.fetch(RULES):
                found.rules.setdefault(r["tab"], set()).add(r["rule"])
            found.rows = {r["tab"]: r["n"] for r in await conn.fetch(ROWS)}
            if "alembic_version" in found.columns:
                rows = await conn.fetch("SELECT version_num FROM public.alembic_version ORDER BY 1")
                found.versions = [r["version_num"] for r in rows]
            return found
    finally:
        await conn.close()


def known_updates() -> set[str]:
    text = "\n".join(p.read_text(encoding="utf-8") for p in VERSIONS.glob("*.py"))
    return set(re.findall(r'^revision = "([^"]+)"', text, flags=re.M))


def bullets(items: list[str]) -> list[str]:
    return [f"- {i}" for i in items] or ["- none"]


def report(reference: Schema, live: Schema, known: set[str]) -> str:
    want = {t: c for t, c in reference.columns.items() if t != "alembic_version"}
    have = {t: c for t, c in live.columns.items() if t != "alembic_version"}
    both = sorted(want.keys() & have.keys())

    if live.versions is None:
        history = ["the alembic_version table does not exist"]
    else:
        strange = " (NOT an update in this repo)"
        history = [f"`{v}`" + ("" if v in known else strange) for v in live.versions]
        history = history or ["the alembic_version table is empty"]
    tables = [
        f"`{t}`: " + ", ".join(f"{c} {kind}" for c, (kind, *_) in want[t].items())
        for t in sorted(want.keys() - have.keys())
    ]
    columns, types, demanded, unique, plain = [], [], [], [], []
    required, rules, extra = [], [], []
    for t in both:
        columns += [f"`{t}.{c}` {want[t][c][0]}" for c in want[t] if c not in have[t]]
        types += [
            f"`{t}.{c}`: live {have[t][c][0]}, expected {want[t][c][0]}"
            for c in want[t]
            if c in have[t] and have[t][c][0] != want[t][c][0]
        ]
        demanded += [
            f"`{t}.{c}`" for c, (_, _, must, _) in have[t].items() if must and c not in want[t]
        ]
        for c in (c for c in want[t] if c in have[t]):
            if want[t][c][1] != have[t][c][1]:
                state = "must be filled in" if have[t][c][1] else "may be empty"
                required.append(f"`{t}.{c}`: live {state}, expected the opposite")
            if want[t][c][3] and not have[t][c][3]:
                required.append(f"`{t}.{c}`: live has no default")
        rules += [
            f"`{t}` {x}" for x in sorted(reference.rules.get(t, set()) - live.rules.get(t, set()))
        ]
        for uniq, keys in sorted(reference.indexes.get(t, set()) - live.indexes.get(t, set())):
            (unique if uniq else plain).append(f"`{t}` {keys}")
        own = live.rules.get(t, set()) - reference.rules.get(t, set())
        keys_only = live.indexes.get(t, set()) - reference.indexes.get(t, set())
        extra += [f"`{t}` {x}" for x in sorted(own | {k for uniq, k in keys_only if uniq})]
    rows = [
        f"`{t}`: {'not known' if live.rows[t] < 0 else live.rows[t]}"
        + ("" if t in want else " (no migration makes this table)")
        for t in sorted(have)
    ]
    sections = [
        ("Update history the live database holds (alembic_version)", history),
        ("Missing tables", tables),
        ("Missing columns", columns),
        ("Columns of another type", types),
        ("Extra live columns that must be filled in and have no default", demanded),
        ("Columns with another empty or default rule", required),
        ("Missing unique keys", unique),
        ("Missing links between tables and value checks", rules),
        ("Extra live keys, links and value checks (can refuse new rows)", extra),
        ("Missing plain indexes (speed only)", plain),
        ("Live tables and Postgres's estimate of their rows", rows),
    ]
    out = [
        "# Live database compared with the migrations",
        "",
        "Not compared: the text of defaults, functions, triggers and extensions.",
        "",
    ]
    for title, items in sections:
        out += [f"## {title}", "", *bullets(items), ""]
    return "\n".join(out)


async def main() -> None:
    urls = [os.environ.get("REFERENCE_URL", ""), os.environ.get("LIVE_URL", "")]
    if not all(urls):
        sys.exit("REFERENCE_URL and LIVE_URL must both be set")
    try:
        reference, live = await asyncio.gather(*(read(u) for u in urls))
    except Exception as err:
        # Not the message: for a malformed address it can quote part of the password.
        code = getattr(err, "sqlstate", None) or "no database code"
        sys.exit(f"Could not read a database: {type(err).__name__} ({code})")
    if not reference.columns:
        sys.exit("The reference database is empty, so there is nothing to compare with")
    print(report(reference, live, known_updates()))


if __name__ == "__main__":
    asyncio.run(main())

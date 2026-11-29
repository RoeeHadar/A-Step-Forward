"""AS-156: public GET /v1/search must not put exception/config detail in `warning`.

The inner GraphRAG search is replaced (sys.modules) by one that raises a Postgres-shaped error, and
by a missing module; the warning must be the generic sentence, with the detail only in the server
log.
No DB, no network.
"""

from __future__ import annotations

import logging
import os
import re
import sys
import types

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("RATE_LIMIT_ENABLED", "false")

from app.routers import search

PG_TEXT = 'column "embedding" of relation "content_chunks" does not exist'
LEAK = re.compile(
    r"relation|column|constraint|content_chunks|42703|NEO4J|DATABASE_URL|GraphRAG|Traceback", re.I
)
GENERIC = "Search is temporarily unavailable. Please try again later."


def _install(monkeypatch, retrieval):
    for name in ("services", "services.graphrag"):
        monkeypatch.setitem(sys.modules, name, types.ModuleType(name))
    if retrieval is None:
        monkeypatch.setitem(sys.modules, "services.graphrag.retrieval", None)  # -> ImportError
    else:
        monkeypatch.setitem(sys.modules, "services.graphrag.retrieval", retrieval)


async def _get():
    app = FastAPI()
    app.include_router(search.router)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as client:
        return await client.get("/v1/search", params={"q": "derivative"})


async def test_search_exception_warning_is_generic(monkeypatch, caplog):
    async def boom(q, top_k=5):
        raise RuntimeError(PG_TEXT)

    mod = types.ModuleType("services.graphrag.retrieval")
    mod.hybrid_search = boom
    _install(monkeypatch, mod)
    caplog.set_level(logging.ERROR, logger="app.routers.search")
    res = await _get()
    assert res.status_code == 200
    body = res.json()
    assert not LEAK.search(res.text), res.text
    assert body["results"] == []
    assert body["warning"] == GENERIC
    logged = [r for r in caplog.records if body["request_id"] in r.getMessage()]
    assert logged and PG_TEXT in str(logged[0].exc_info[1])


async def test_search_import_error_warning_is_generic(monkeypatch):
    _install(monkeypatch, None)
    res = await _get()
    assert res.status_code == 200
    assert res.json() == {"results": [], "warning": GENERIC}
    assert not LEAK.search(res.text), res.text

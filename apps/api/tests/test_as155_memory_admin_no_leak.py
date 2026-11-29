"""AS-155: POST /v1/admin/dream must not return exception text (DB/driver detail) to the client.

The memory service factory is patched to raise a Postgres-shaped error; the 500 body must carry
only a generic error and a request id, and the detail must be logged server-side under that id.
No DB, no network.
"""

from __future__ import annotations

import logging
import os
import re

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("RATE_LIMIT_ENABLED", "false")

from app.routers import memory_admin

PG_TEXT = 'column "updated_at" of relation "concept_mastery" does not exist'
LEAK = re.compile(r"relation|column|constraint|concept_mastery|42703|SELECT|INSERT|Traceback", re.I)
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


class _PgError(Exception):
    sqlstate = "42703"


async def test_dream_500_has_request_id_and_no_db_text(monkeypatch, caplog):
    import memory_service.api as mem_api

    def boom():
        raise _PgError(PG_TEXT)

    monkeypatch.setattr(mem_api, "get_memory_service", boom)
    monkeypatch.setattr(memory_admin, "get_settings", lambda: type("S", (), {"admin_key": ""})())
    app = FastAPI()
    app.include_router(memory_admin.router)
    caplog.set_level(logging.ERROR, logger=memory_admin.logger.name)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as client:
        res = await client.post("/v1/admin/dream", params={"learner_id": "u1"})
    assert res.status_code == 500
    assert not LEAK.search(res.text), res.text
    detail = res.json()["detail"]
    assert detail["error"] == "internal_error"
    assert UUID.match(detail["request_id"])
    logged = [r for r in caplog.records if detail["request_id"] in r.getMessage()]
    assert logged, "detail must be logged server-side under the request id"
    assert logged[0].exc_info and PG_TEXT in str(logged[0].exc_info[1])


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-q"]))

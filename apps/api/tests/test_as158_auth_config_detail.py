"""AS-158: auth failures caused by server configuration must not name settings in the response body.

The AppError handler returns ``{"error": exc.to_dict()}`` to the client, so the AuthError message
is client text. Missing or unreachable Clerk JWKS -> generic "authentication unavailable"; the
config detail goes to the server log only. No network: the JWKS fetch fails on a placeholder URL.
"""

from __future__ import annotations

import asyncio
import logging
from types import SimpleNamespace

import httpx
import pytest
from app.core import auth
from schemas.errors import AuthError

CONFIG = ("CLERK_JWKS_URL", "JWKS URL", "not configured", "check ")


def _fetch(monkeypatch: pytest.MonkeyPatch, url: str) -> AuthError:
    monkeypatch.setattr(auth, "get_settings", lambda: SimpleNamespace(clerk_jwks_url=url))
    monkeypatch.setattr(auth, "_jwks_cache", None)
    with pytest.raises(AuthError) as ei:
        asyncio.run(auth._fetch_jwks())
    return ei.value


def _assert_generic(err: AuthError) -> None:
    body = str({"error": err.to_dict()})
    assert err.to_dict()["message"] == auth.AUTH_UNAVAILABLE
    for word in CONFIG:
        assert word not in body, body


def test_missing_jwks_url_body_is_generic(monkeypatch: pytest.MonkeyPatch, caplog) -> None:
    caplog.set_level(logging.WARNING, logger="app.core.auth")
    _assert_generic(_fetch(monkeypatch, ""))
    assert any("not configured" in r.getMessage() for r in caplog.records)


def test_unreachable_jwks_body_is_generic(monkeypatch: pytest.MonkeyPatch, caplog) -> None:
    async def fail(*_a, **_k):
        raise httpx.ConnectError("placeholder: no network")

    monkeypatch.setattr(httpx.AsyncClient, "get", fail)
    caplog.set_level(logging.WARNING, logger="app.core.auth")
    _assert_generic(_fetch(monkeypatch, "https://placeholder.invalid/.well-known/jwks.json"))
    assert any("CLERK_JWKS_URL" in r.getMessage() for r in caplog.records)


def test_invalid_jwks_json_body_is_generic(monkeypatch: pytest.MonkeyPatch, caplog) -> None:
    """AS-159: a JWKS response that is not JSON gives the generic auth error, detail in the log."""

    async def not_json(*_a, **_k):
        return httpx.Response(200, text="<html>not json</html>", request=httpx.Request("GET", _a[-1]))

    monkeypatch.setattr(httpx.AsyncClient, "get", not_json)
    caplog.set_level(logging.WARNING, logger="app.core.auth")
    err = _fetch(monkeypatch, "https://placeholder.invalid/.well-known/jwks.json")
    _assert_generic(err)
    assert "JWKS" not in err.to_dict()["message"]
    assert any("not valid JSON" in r.getMessage() for r in caplog.records)

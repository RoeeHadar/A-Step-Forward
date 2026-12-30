"""POST /v1/bookings must refuse callers unless BOOKING_API_SECRET is set and matches."""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator

import pytest
from app.core.db import get_db
from app.core.settings import get_settings
from app.main import create_app
from httpx import ASGITransport, AsyncClient, Response

SECRET = "test-booking-secret"
BOOKING = {
    "name": "Test Person",
    "email": "test@example.com",
    "date": "2027-01-10",
    "time": "16:00",
    "duration_h": 1,
    "subject": "math",
}


@pytest.fixture(autouse=True)
def _local_settings(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "false")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture
def saved(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Replace only the database insert, so no test needs a database."""
    names: list[str] = []

    async def fake_insert(session: object, *, name: str, **_: object) -> str:
        names.append(name)
        return "booking-1"

    monkeypatch.setattr("app.stores.content_store.insert_booking", fake_insert)
    return names


async def _post(monkeypatch: pytest.MonkeyPatch, configured: str, sent: str | None) -> Response:
    monkeypatch.setenv("BOOKING_API_SECRET", configured)
    get_settings.cache_clear()
    app = create_app()

    async def no_db() -> AsyncIterator[None]:
        yield None

    app.dependency_overrides[get_db] = no_db
    headers = {} if sent is None else {b"X-Booking-Secret": sent.encode()}
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        return await client.post("/v1/bookings", json=BOOKING, headers=headers)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("configured", "sent"),
    [
        pytest.param("", None, id="secret-not-configured"),
        pytest.param("", "", id="secret-not-configured-empty-header"),
        pytest.param("", "anything", id="secret-not-configured-any-header"),
        pytest.param("   ", "   ", id="blank-secret-configured"),
        pytest.param(SECRET, None, id="header-missing"),
        pytest.param(SECRET, "wrong", id="header-wrong"),
        pytest.param(SECRET, "é", id="header-not-ascii"),
    ],
)
async def test_booking_refused_and_not_saved(
    monkeypatch: pytest.MonkeyPatch, saved: list[str], configured: str, sent: str | None
) -> None:
    resp = await _post(monkeypatch, configured, sent)
    assert resp.status_code == 403
    assert saved == []


@pytest.mark.asyncio
async def test_booking_saved_with_matching_secret(
    monkeypatch: pytest.MonkeyPatch, saved: list[str]
) -> None:
    resp = await _post(monkeypatch, SECRET, SECRET)
    assert resp.status_code == 200
    assert resp.json()["id"] == "booking-1"
    assert saved == ["Test Person"]

"""POST /v1/admin/dream must refuse callers unless ADMIN_KEY is set and matches."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from app.core.settings import get_settings
from app.main import create_app
from httpx import ASGITransport, AsyncClient
from schemas.memory import MemoryRecord

KEY = "test-admin-key"


@pytest.fixture(autouse=True)
def _local_settings(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "false")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture
def dream_calls(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Replace only the clean-up itself, so no test touches a memory store."""
    calls: list[str] = []

    async def fake_dream(repo, *, learner_id: str, **_) -> SimpleNamespace:
        calls.append(learner_id)
        return SimpleNamespace(
            learner_id=learner_id,
            items_reviewed=3,
            items_promoted=0,
            items_archived=1,
            items_merged=0,
        )

    monkeypatch.setattr("memory_service.hygiene.dreaming.dream", fake_dream)
    return calls


async def _post(monkeypatch: pytest.MonkeyPatch, configured: str, sent: str | None):
    monkeypatch.setenv("ADMIN_KEY", configured)
    get_settings.cache_clear()
    headers = {} if sent is None else {b"X-Admin-Key": sent.encode()}
    transport = ASGITransport(app=create_app())
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        return await client.post(
            "/v1/admin/dream", params={"learner_id": "learner-test-1"}, headers=headers
        )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("configured", "sent"),
    [
        pytest.param("", None, id="key-not-configured"),
        pytest.param("", "", id="key-not-configured-empty-header"),
        pytest.param("", "anything", id="key-not-configured-any-header"),
        pytest.param("   ", "   ", id="blank-key-configured"),
        pytest.param(KEY, None, id="header-missing"),
        pytest.param(KEY, "wrong", id="header-wrong"),
        pytest.param(KEY, "é", id="header-not-ascii"),
    ],
)
async def test_dream_refused_and_not_run(
    monkeypatch: pytest.MonkeyPatch, dream_calls: list[str], configured: str, sent: str | None
) -> None:
    resp = await _post(monkeypatch, configured, sent)
    assert resp.status_code == 403
    assert dream_calls == []


@pytest.mark.asyncio
async def test_dream_runs_with_matching_key(
    monkeypatch: pytest.MonkeyPatch, dream_calls: list[str]
) -> None:
    resp = await _post(monkeypatch, KEY, KEY)
    assert resp.status_code == 200
    assert dream_calls == ["learner-test-1"]


@pytest.mark.asyncio
async def test_successful_dream_reports_its_counts(monkeypatch: pytest.MonkeyPatch) -> None:
    """Runs the real clean-up over two strong and one weak in-memory records."""
    records = [
        MemoryRecord(id=str(s), learner_id="learner-test-1", salience=s, decay_tau_days=30.0)
        for s in (1.0, 0.9, 0.01)
    ]

    archived: list[str] = []

    class InMemoryRepo:
        def __init__(self, settings: object) -> None:
            self.settings = settings

        async def iter_for_learner(self, learner_id: str) -> list[MemoryRecord]:
            return records

        async def upsert(self, record: MemoryRecord) -> None:
            archived.append(record.id)

    async def two_duplicates(*_: object, **__: object) -> list[object]:
        return [object(), object()]

    monkeypatch.setattr("memory_service.stores.repository.MemoryRepository", InMemoryRepo)
    monkeypatch.setattr("memory_service.hygiene.dreaming.find_near_duplicates", two_duplicates)
    resp = await _post(monkeypatch, KEY, KEY)
    assert resp.status_code == 200
    assert resp.json() == {
        "learner_id": "learner-test-1",
        "items_reviewed": 3,
        "items_promoted": 0,
        "items_archived": 1,
        "items_merged": 2,
    }
    assert archived == ["0.01"]

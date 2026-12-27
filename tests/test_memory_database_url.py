"""The memory service must accept the URL formats Neon and CI hand out."""

from __future__ import annotations

import pytest
from memory_service.stores.database import _normalize_url


@pytest.mark.parametrize(
    ("raw", "clean", "connect_args"),
    [
        (
            "postgresql://u:p@host/db?sslmode=require&channel_binding=require",
            "postgresql+asyncpg://u:p@host/db",
            {"ssl": True},
        ),
        ("postgres://u:p@host/db", "postgresql+asyncpg://u:p@host/db", {}),
        ("postgresql+asyncpg://u:p@host:5432/db", "postgresql+asyncpg://u:p@host:5432/db", {}),
    ],
)
def test_normalize_url(raw: str, clean: str, connect_args: dict[str, bool]) -> None:
    assert _normalize_url(raw) == (clean, connect_args)

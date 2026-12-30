"""Check for addresses protected by one shared secret sent in a header."""

from __future__ import annotations

import hmac


def shared_secret_matches(configured: str, sent: str | None) -> bool:
    """True only if a non-blank secret is configured and ``sent`` equals it."""
    expected = configured.strip()
    return bool(expected) and hmac.compare_digest((sent or "").encode(), expected.encode())

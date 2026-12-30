from __future__ import annotations

from enum import StrEnum
from typing import Any
from datetime import datetime, timezone

from pydantic import Field

from ._dynamic import FlexibleModel, flexible_model
from .common import Provenance


class MemoryType(StrEnum):
    WORKING = "working"
    EPISODIC = "episodic"
    SEMANTIC = "semantic"
    PROCEDURAL = "procedural"
    AFFECTIVE = "affective"
    CONTEXT = "context"
    REFLECTIVE = "reflective"
    SOURCE = "source"


class MemoryAccessPolicy(FlexibleModel):
    read: set[MemoryType] = Field(default_factory=set)
    write: set[MemoryType] = Field(default_factory=set)


class MemoryRecord(FlexibleModel):
    id: str = ""
    learner_id: str = ""
    type: MemoryType = MemoryType.SEMANTIC
    content: str = ""
    summary: str | None = None
    tags: list[str] = Field(default_factory=list)
    valence: float = 0.0
    salience: float | None = None
    confidence: float | None = None
    decay_tau_days: float | None = None
    provenance: Provenance = Field(default_factory=Provenance)
    expires_at: str | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    last_accessed_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    archived_at: datetime | None = None
    deleted_at: datetime | None = None


class MemoryUpdateInput(FlexibleModel):
    learner_id: str = ""
    type: MemoryType = MemoryType.SEMANTIC
    content: str = ""
    summary: str | None = None
    tags: list[str] = Field(default_factory=list)
    valence: float | None = None
    importance_hint: float | None = None
    provenance: Provenance = Field(default_factory=Provenance)
    expires_at: str | None = None


class MemoryWriteInput(MemoryUpdateInput):
    pass


class MemorySearchInput(FlexibleModel):
    learner_id: str = ""
    query: str = ""
    types: list[MemoryType] = Field(default_factory=list)


class MemoryHealthReport(FlexibleModel):
    learner_id: str = ""
    window_start: datetime | None = None
    window_end: datetime | None = None
    items_reviewed: int = 0
    items_promoted: int = 0
    items_archived: int = 0
    items_merged: int = 0
    conflicts_resolved: int = 0
    conflicts_pending: int = 0
    coverage_gaps: list[str] = Field(default_factory=list)
    drift_notes: list[str] = Field(default_factory=list)


def __getattr__(name: str) -> Any:
    model = flexible_model(name)
    globals()[name] = model
    return model

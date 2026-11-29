"""Public hybrid GraphRAG search (graceful degradation when DB/Neo4j unavailable)."""

from __future__ import annotations

import logging
import uuid

from fastapi import APIRouter, Query

logger = logging.getLogger(__name__)

SEARCH_UNAVAILABLE = "Search is temporarily unavailable. Please try again later."

router = APIRouter(prefix="/v1/search", tags=["search"])


@router.get("")
async def hybrid_search(q: str = Query(..., min_length=1), top_k: int = Query(5, ge=1, le=50)):
    """
    Hybrid GraphRAG search: vector similarity (pgvector) + KG walk (Neo4j).
    Falls back to vector-only if Neo4j is unavailable.
    """
    try:
        from services.graphrag.retrieval import hybrid_search as _hybrid

        results = await _hybrid(q, top_k=top_k)
        return {"results": results, "warning": None}
    except ImportError:
        # AS-156: public endpoint; config/exception detail goes to the server log only.
        logger.warning("search: GraphRAG service not importable")
        return {"results": [], "warning": SEARCH_UNAVAILABLE}
    except Exception:
        request_id = str(uuid.uuid4())
        logger.exception("search: hybrid search failed request_id=%s", request_id)
        return {"results": [], "warning": SEARCH_UNAVAILABLE, "request_id": request_id}

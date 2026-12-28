import logging
import time
from typing import Optional

from qdrant_client.models import FieldCondition, Filter, MatchAny, MatchValue

from app.core.config import get_settings
from app.core.qdrant import get_qdrant_client
from app.embeddings.service import get_embedding_service
from app.retrieval.types import RetrievalFilters, RetrievedChunk

logger = logging.getLogger(__name__)


def _build_qdrant_filter(filters: RetrievalFilters) -> Filter:
    must = [
        FieldCondition(
            key="organization_id",
            match=MatchValue(value=filters.organization_id),
        )
    ]
    if filters.department_id:
        must.append(
            FieldCondition(key="department_id", match=MatchValue(value=filters.department_id))
        )
    if filters.project_id:
        must.append(
            FieldCondition(key="project_id", match=MatchValue(value=filters.project_id))
        )
    if filters.document_type:
        must.append(
            FieldCondition(key="document_type", match=MatchValue(value=filters.document_type))
        )
    if filters.document_ids:
        must.append(
            FieldCondition(key="document_id", match=MatchAny(any=filters.document_ids))
        )
    return Filter(must=must)


def dense_search(
    query: str,
    filters: RetrievalFilters,
    top_k: int = 24,
    query_vector: Optional[list[float]] = None,
) -> tuple[list[RetrievedChunk], int]:
    """Run dense semantic similarity search in Qdrant scoped by organization_id."""
    settings = get_settings()
    client = get_qdrant_client()
    if not client.collection_exists(settings.qdrant_collection):
        return [], 0

    emb_ms = 0
    if query_vector is None:
        start_emb = time.perf_counter()
        query_vector = get_embedding_service().embed_query(query)
        emb_ms = int((time.perf_counter() - start_emb) * 1000)

    q_filter = _build_qdrant_filter(filters)

    # Support both newer query_points API and older search API cleanly
    if hasattr(client, "query_points"):
        response = client.query_points(
            collection_name=settings.qdrant_collection,
            query=query_vector,
            query_filter=q_filter,
            limit=top_k,
            with_payload=True,
        )
        points = response.points
    else:
        points = client.search(
            collection_name=settings.qdrant_collection,
            query_vector=query_vector,
            query_filter=q_filter,
            limit=top_k,
            with_payload=True,
        )

    results: list[RetrievedChunk] = []
    for pt in points:
        payload = pt.payload or {}
        chunk_id = str(payload.get("chunk_id") or pt.id)
        score = float(pt.score)
        results.append(
            RetrievedChunk(
                chunk_id=chunk_id,
                document_id=str(payload.get("document_id", "")),
                document_title=str(payload.get("document_title", "Untitled Document")),
                content=str(payload.get("content", "")),
                page_number=payload.get("page_number"),
                section_title=payload.get("section_title") or None,
                heading_path=payload.get("heading_path") or None,
                source_location=f"p.{payload['page_number']}" if payload.get("page_number") else None,
                document_date=payload.get("document_date") or None,
                document_type=payload.get("document_type") or None,
                chunk_index=int(payload.get("chunk_index", 0) or 0),
                dense_score=score,
                final_score=score,
            )
        )
    return results, emb_ms

import hashlib
import logging
import time
from typing import Optional

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.embeddings.reranker import get_reranker
from app.retrieval.bm25 import bm25_search
from app.retrieval.dense import dense_search
from app.retrieval.types import RetrievalFilters, RetrievalMode, RetrievalResult, RetrievedChunk

logger = logging.getLogger(__name__)


def reciprocal_rank_fusion(
    ranked_lists: list[list[RetrievedChunk]],
    rrf_k: int = 60,
) -> list[RetrievedChunk]:
    """Fuse multiple ranked candidate lists using Reciprocal Rank Fusion (RRF)."""
    merged: dict[str, RetrievedChunk] = {}
    rrf_scores: dict[str, float] = {}

    for rlist in ranked_lists:
        for rank, item in enumerate(rlist, start=1):
            rrf_scores[item.chunk_id] = rrf_scores.get(item.chunk_id, 0.0) + 1.0 / (rrf_k + rank)
            if item.chunk_id not in merged:
                merged[item.chunk_id] = item
            else:
                existing = merged[item.chunk_id]
                if existing.dense_score is None and item.dense_score is not None:
                    existing.dense_score = item.dense_score
                if existing.bm25_score is None and item.bm25_score is not None:
                    existing.bm25_score = item.bm25_score
                if not existing.source_location and item.source_location:
                    existing.source_location = item.source_location

    fused = []
    for cid, chunk in merged.items():
        score = rrf_scores[cid]
        chunk.rrf_score = score
        chunk.final_score = score
        fused.append(chunk)

    fused.sort(key=lambda c: c.final_score, reverse=True)
    return fused


def deduplicate_chunks(chunks: list[RetrievedChunk]) -> list[RetrievedChunk]:
    """Remove exact duplicate passages while preserving the highest-ranked copy."""
    seen_hashes: set[str] = set()
    unique: list[RetrievedChunk] = []
    for chunk in chunks:
        norm = " ".join(chunk.content.lower().split())
        digest = hashlib.sha256(norm.encode("utf-8")).hexdigest()
        if digest in seen_hashes:
            continue
        seen_hashes.add(digest)
        unique.append(chunk)
    return unique


def retrieve(
    db: Session,
    query: str,
    filters: RetrievalFilters,
    mode: RetrievalMode = "hybrid",
    top_k: Optional[int] = None,
    candidate_k: Optional[int] = None,
    rrf_k: Optional[int] = None,
) -> RetrievalResult:
    """Execute retrieval in one of four modes: dense, bm25, hybrid, hybrid_rerank."""
    settings = get_settings()
    top_k = top_k or settings.retrieval_top_k
    candidate_k = max(top_k, candidate_k or settings.retrieval_candidate_k)
    rrf_k = rrf_k or settings.rrf_k

    start = time.perf_counter()
    emb_ms = 0
    rerank_applied = False

    if mode == "dense":
        candidates, emb_ms = dense_search(query, filters, top_k=candidate_k)
        candidates = deduplicate_chunks(candidates)
        selected = candidates[:top_k]
    elif mode == "bm25":
        candidates = bm25_search(db, query, filters, top_k=candidate_k)
        candidates = deduplicate_chunks(candidates)
        selected = candidates[:top_k]
    elif mode in ("hybrid", "hybrid_rerank"):
        dense_res, emb_ms = dense_search(query, filters, top_k=candidate_k)
        bm25_res = bm25_search(db, query, filters, top_k=candidate_k)
        fused = reciprocal_rank_fusion([dense_res, bm25_res], rrf_k=rrf_k)
        candidates = deduplicate_chunks(fused)

        if mode == "hybrid_rerank":
            reranker = get_reranker()
            if reranker.enabled and candidates:
                passages = [c.content for c in candidates]
                try:
                    scores = reranker.rerank(query, passages)
                    for chunk, score in zip(candidates, scores):
                        chunk.rerank_score = score
                        chunk.final_score = score
                    candidates.sort(key=lambda c: c.final_score, reverse=True)
                    rerank_applied = True
                except Exception as exc:
                    logger.warning("Reranker failed, falling back to RRF ranking: %s", exc)
        selected = candidates[:top_k]
    else:
        raise ValueError(f"Unsupported retrieval mode: {mode}")

    total_ms = int((time.perf_counter() - start) * 1000)
    return RetrievalResult(
        query=query,
        mode=mode,
        chunks=selected,
        latency_ms=total_ms,
        embedding_latency_ms=emb_ms,
        rerank_applied=rerank_applied,
        candidates_considered=len(candidates),
    )

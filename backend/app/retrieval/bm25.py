import re
from rank_bm25 import BM25Okapi
from sqlalchemy.orm import Session

from app.models.entities import Document, DocumentChunk
from app.retrieval.types import RetrievalFilters, RetrievedChunk

_TOKEN_RE = re.compile(r"[a-z0-9_]+")


def tokenize(text: str) -> list[str]:
    return _TOKEN_RE.findall(text.lower())


def bm25_search(
    db: Session,
    query: str,
    filters: RetrievalFilters,
    top_k: int = 24,
) -> list[RetrievedChunk]:
    """Run org-scoped BM25 keyword search over indexed document chunks."""
    q = (
        db.query(DocumentChunk, Document)
        .join(Document, DocumentChunk.document_id == Document.id)
        .filter(
            DocumentChunk.organization_id == filters.organization_id,
            Document.organization_id == filters.organization_id,
            Document.status == "indexed",
        )
    )
    if filters.department_id:
        q = q.filter(Document.department_id == filters.department_id)
    if filters.project_id:
        q = q.filter(Document.project_id == filters.project_id)
    if filters.document_type:
        q = q.filter(Document.document_type == filters.document_type)
    if filters.document_ids:
        q = q.filter(Document.id.in_(filters.document_ids))

    rows = q.all()
    if not rows:
        return []

    query_tokens = tokenize(query)
    if not query_tokens:
        return []

    corpus_tokens = [
        tokenize(f"{doc.title} {chunk.section_title or ''} {chunk.content}")
        for chunk, doc in rows
    ]
    bm25 = BM25Okapi(corpus_tokens)
    scores = bm25.get_scores(query_tokens)

    scored = [
        (float(score), chunk, doc)
        for score, (chunk, doc) in zip(scores, rows)
        if score > 0.0
    ]
    scored.sort(key=lambda item: item[0], reverse=True)

    results: list[RetrievedChunk] = []
    for score, chunk, doc in scored[:top_k]:
        results.append(
            RetrievedChunk(
                chunk_id=chunk.id,
                document_id=doc.id,
                document_title=doc.title,
                content=chunk.content,
                page_number=chunk.page_number,
                section_title=chunk.section_title,
                heading_path=chunk.heading_path,
                source_location=chunk.source_location,
                document_date=doc.document_date.date().isoformat() if doc.document_date else None,
                document_type=doc.document_type,
                chunk_index=chunk.chunk_index,
                bm25_score=score,
                final_score=score,
            )
        )
    return results

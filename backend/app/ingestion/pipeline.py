import logging
from pathlib import Path
from typing import Optional
import uuid

from qdrant_client.models import FieldCondition, Filter, MatchValue, PointStruct
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.qdrant import ensure_collection, get_qdrant_client
from app.embeddings.service import get_embedding_service
from app.ingestion.chunker import chunk_document
from app.ingestion.extractors import extract_document
from app.models.entities import AuditLog, Document, DocumentChunk

logger = logging.getLogger(__name__)


def _parse_iso_datetime(value: Optional[str]):
    if not value:
        return None
    from datetime import datetime, timezone

    try:
        if len(value) == 10:
            return datetime.strptime(value, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def delete_document_vectors(document_id: str, organization_id: str) -> None:
    """Remove all Qdrant vectors belonging to a document within an organization."""
    settings = get_settings()
    client = get_qdrant_client()
    if not client.collection_exists(settings.qdrant_collection):
        return
    try:
        client.delete(
            collection_name=settings.qdrant_collection,
            points_selector=Filter(
                must=[
                    FieldCondition(key="document_id", match=MatchValue(value=document_id)),
                    FieldCondition(key="organization_id", match=MatchValue(value=organization_id)),
                ]
            ),
        )
    except Exception as exc:
        logger.warning("Failed to delete Qdrant vectors for doc %s: %s", document_id, exc)


def process_document(db: Session, document: Document, actor_user_id: Optional[str] = None) -> Document:
    """Execute the full ingestion pipeline: processing -> extracted -> embedding -> indexed | failed."""
    settings = get_settings()
    try:
        document.status = "processing"
        document.error_message = None
        db.commit()

        file_path = Path(document.storage_path)
        if not file_path.exists():
            raise FileNotFoundError(f"Stored document file not found at {file_path}")

        extracted = extract_document(file_path, document.file_extension)
        if not extracted.sections:
            raise ValueError("No readable text content could be extracted from the document.")

        # Preserve user-provided title/author/date; fill missing values from extraction
        if not document.title or document.title == document.filename:
            if extracted.title:
                document.title = extracted.title[:300]
        if not document.author and extracted.author:
            document.author = extracted.author[:200]
        if not document.document_date and extracted.document_date:
            document.document_date = _parse_iso_datetime(extracted.document_date)
        document.page_count = extracted.page_count
        document.metadata_json = {**(document.metadata_json or {}), **extracted.metadata}
        document.status = "extracted"
        db.commit()

        chunk_payloads = chunk_document(
            extracted,
            chunk_size_chars=settings.chunk_size,
            chunk_overlap_chars=settings.chunk_overlap,
        )
        if not chunk_payloads:
            raise ValueError("Chunking produced zero chunks from extracted content.")

        # Cache existing content_hash -> embedding lookup via DB reuse? For Qdrant indexing,
        # we embed locally with EmbeddingService's content-hash cache.
        document.status = "embedding"
        db.commit()

        emb_service = get_embedding_service()
        texts = [c.content for c in chunk_payloads]
        vectors = emb_service.embed_texts(texts, use_cache=True)
        vector_dim = len(vectors[0])

        # Ensure Qdrant collection exists and matches model dimension
        ensure_collection(vector_size=vector_dim, model_name=emb_service.model_name)

        # Clean previous chunks & vectors for idempotent reindexing
        delete_document_vectors(document.id, document.organization_id)
        db.query(DocumentChunk).filter(
            DocumentChunk.document_id == document.id,
            DocumentChunk.organization_id == document.organization_id,
        ).delete(synchronize_session=False)
        db.flush()

        qdrant_points: list[PointStruct] = []
        for cp, vec in zip(chunk_payloads, vectors):
            point_id = str(uuid.uuid4())
            chunk_row = DocumentChunk(
                document_id=document.id,
                organization_id=document.organization_id,
                version_number=document.current_version,
                chunk_index=cp.chunk_index,
                content=cp.content,
                content_hash=cp.content_hash,
                token_count=cp.token_count,
                page_number=cp.page_number,
                section_title=cp.section_title,
                heading_path=cp.heading_path,
                source_location=cp.source_location,
                embedding_model=emb_service.model_name,
                vector_dimension=vector_dim,
                qdrant_point_id=point_id,
                metadata_json=cp.metadata,
            )
            db.add(chunk_row)
            db.flush()

            qdrant_points.append(
                PointStruct(
                    id=point_id,
                    vector=vec,
                    payload={
                        "organization_id": document.organization_id,
                        "document_id": document.id,
                        "chunk_id": chunk_row.id,
                        "department_id": document.department_id or "",
                        "project_id": document.project_id or "",
                        "document_type": document.document_type,
                        "document_title": document.title,
                        "document_date": document.document_date.date().isoformat()
                        if document.document_date
                        else "",
                        "page_number": cp.page_number,
                        "section_title": cp.section_title or "",
                        "heading_path": cp.heading_path or "",
                        "chunk_index": cp.chunk_index,
                        "version_number": document.current_version,
                        "embedding_model": emb_service.model_name,
                        "content": cp.content,
                    },
                )
            )

        qdrant_client = get_qdrant_client()
        qdrant_client.upsert(
            collection_name=settings.qdrant_collection,
            points=qdrant_points,
        )

        document.status = "indexed"
        document.error_message = None
        document.metadata_json = {
            **(document.metadata_json or {}),
            "chunk_count": len(chunk_payloads),
            "embedding_model": emb_service.model_name,
            "vector_dimension": vector_dim,
        }
        db.add(
            AuditLog(
                organization_id=document.organization_id,
                user_id=actor_user_id,
                action="document.indexed",
                resource_type="document",
                resource_id=document.id,
                details_json={
                    "chunks": len(chunk_payloads),
                    "embedding_model": emb_service.model_name,
                    "vector_dimension": vector_dim,
                },
            )
        )
        db.commit()
        db.refresh(document)
        return document

    except Exception as exc:
        logger.exception("Document ingestion failed for %s: %s", document.id, exc)
        db.rollback()
        failed_doc = db.query(Document).filter(Document.id == document.id).first()
        if failed_doc is not None:
            failed_doc.status = "failed"
            failed_doc.error_message = str(exc)[:1000]
            db.add(
                AuditLog(
                    organization_id=failed_doc.organization_id,
                    user_id=actor_user_id,
                    action="document.failed",
                    resource_type="document",
                    resource_id=failed_doc.id,
                    details_json={"error": str(exc)[:500]},
                )
            )
            db.commit()
            db.refresh(failed_doc)
            return failed_doc
        raise

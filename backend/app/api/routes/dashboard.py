from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.entities import (
    Contradiction,
    Conversation,
    Document,
    DocumentChunk,
    HistoricalEvent,
    KnowledgeGap,
    KnowledgeRelationship,
    User,
)
from app.schemas.system import DashboardMetricsResponse
from app.security.auth import get_current_user

router = APIRouter(prefix="/dashboard", tags=["Dashboard"])


@router.get("/metrics", response_model=DashboardMetricsResponse)
def get_dashboard_metrics(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DashboardMetricsResponse:
    org_id = current_user.organization_id

    rows = (
        db.query(Document.status, func.count(Document.id))
        .filter(Document.organization_id == org_id)
        .group_by(Document.status)
        .all()
    )
    status_breakdown = {status_val: count for status_val, count in rows}
    total_documents = sum(status_breakdown.values())
    indexed_documents = status_breakdown.get("indexed", 0)
    failed_documents = status_breakdown.get("failed", 0)
    processing_documents = sum(
        status_breakdown.get(s, 0) for s in ("uploaded", "processing", "extracted", "embedding")
    )

    total_chunks = (
        db.query(func.count(DocumentChunk.id))
        .filter(DocumentChunk.organization_id == org_id)
        .scalar()
        or 0
    )
    historical_incidents = (
        db.query(func.count(HistoricalEvent.id))
        .filter(
            HistoricalEvent.organization_id == org_id,
            HistoricalEvent.event_type.in_(["incident", "failure"]),
        )
        .scalar()
        or 0
    )
    discovered_relationships = (
        db.query(func.count(KnowledgeRelationship.id))
        .filter(KnowledgeRelationship.organization_id == org_id)
        .scalar()
        or 0
    )
    unresolved_contradictions = (
        db.query(func.count(Contradiction.id))
        .filter(
            Contradiction.organization_id == org_id,
            Contradiction.resolution_status.in_(["needs_investigation", "confirmed"]),
        )
        .scalar()
        or 0
    )
    knowledge_gaps = (
        db.query(func.count(KnowledgeGap.id))
        .filter(KnowledgeGap.organization_id == org_id, KnowledgeGap.status == "open")
        .scalar()
        or 0
    )
    conversations_count = (
        db.query(func.count(Conversation.id))
        .filter(Conversation.organization_id == org_id)
        .scalar()
        or 0
    )

    recent_docs = (
        db.query(Document)
        .filter(Document.organization_id == org_id)
        .order_by(Document.created_at.desc())
        .limit(8)
        .all()
    )

    return DashboardMetricsResponse(
        total_documents=total_documents,
        indexed_documents=indexed_documents,
        processing_documents=processing_documents,
        failed_documents=failed_documents,
        total_chunks=total_chunks,
        historical_incidents=historical_incidents,
        discovered_relationships=discovered_relationships,
        unresolved_contradictions=unresolved_contradictions,
        knowledge_gaps=knowledge_gaps,
        conversations_count=conversations_count,
        recent_documents=[
            {
                "id": doc.id,
                "title": doc.title,
                "document_type": doc.document_type,
                "status": doc.status,
                "created_at": doc.created_at.isoformat(),
            }
            for doc in recent_docs
        ],
        status_breakdown=status_breakdown,
    )

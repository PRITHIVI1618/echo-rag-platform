from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.entities import Citation, Conversation, Message, User
from app.rag.llm_provider import LLMConfigurationError
from app.rag.pipeline import run_rag_query, stream_rag_query
from app.retrieval.hybrid import retrieve
from app.retrieval.types import RetrievalFilters
from app.schemas.query import (
    CitationResponse,
    ConversationDetail,
    ConversationSummary,
    MessageItem,
    QueryRequest,
    QueryResponse,
    RetrieveRequest,
    RetrieveResponse,
    RetrievedChunkResponse,
)
from app.security.auth import get_current_user

router = APIRouter(tags=["RAG & Query"])


def _chunk_to_schema(c) -> RetrievedChunkResponse:
    return RetrievedChunkResponse(
        chunk_id=c.chunk_id,
        document_id=c.document_id,
        document_title=c.document_title,
        content=c.content,
        page_number=c.page_number,
        section_title=c.section_title,
        heading_path=c.heading_path,
        source_location=c.source_location,
        document_date=c.document_date,
        document_type=c.document_type,
        dense_score=c.dense_score,
        bm25_score=c.bm25_score,
        rrf_score=c.rrf_score,
        rerank_score=c.rerank_score,
        final_score=round(c.final_score, 4),
    )


@router.post("/retrieve", response_model=RetrieveResponse)
def retrieve_passages(
    payload: RetrieveRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RetrieveResponse:
    filters = RetrievalFilters(
        organization_id=current_user.organization_id,
        department_id=payload.department_id,
        project_id=payload.project_id,
        document_type=payload.document_type,
    )
    res = retrieve(db=db, query=payload.query, filters=filters, mode=payload.mode, top_k=payload.top_k)
    return RetrieveResponse(
        query=res.query,
        mode=res.mode,
        latency_ms=res.latency_ms,
        embedding_latency_ms=res.embedding_latency_ms,
        rerank_applied=res.rerank_applied,
        candidates_considered=res.candidates_considered,
        items=[_chunk_to_schema(c) for c in res.chunks],
    )


@router.post("/query", response_model=QueryResponse)
def query_echo(
    payload: QueryRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> QueryResponse:
    filters = RetrievalFilters(
        organization_id=current_user.organization_id,
        department_id=payload.department_id,
        project_id=payload.project_id,
        document_type=payload.document_type,
    )
    try:
        answer = run_rag_query(
            db=db,
            organization_id=current_user.organization_id,
            user_id=current_user.id,
            query=payload.query,
            retrieval_mode=payload.mode,
            top_k=payload.top_k,
            filters=filters,
            conversation_id=payload.conversation_id,
        )
    except LLMConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"LLM generation failed: {exc}",
        ) from exc

    return QueryResponse(
        conversation_id=answer.conversation_id,
        message_id=answer.message_id,
        answer=answer.answer,
        intent=answer.intent,
        retrieval_mode=answer.retrieval_mode,
        insufficient_evidence=answer.insufficient_evidence,
        citations=[CitationResponse(**c.__dict__) for c in answer.citations],
        retrieved_chunks=[_chunk_to_schema(c) for c in answer.retrieved_chunks],
        model_name=answer.model_name,
        provider=answer.provider,
        retrieval_latency_ms=answer.retrieval_latency_ms,
        embedding_latency_ms=answer.embedding_latency_ms,
        llm_latency_ms=answer.llm_latency_ms,
        total_latency_ms=answer.total_latency_ms,
        prompt_tokens=answer.prompt_tokens,
        completion_tokens=answer.completion_tokens,
        total_tokens=answer.total_tokens,
        query_entities=answer.query_entities,
        query_years=answer.query_years,
    )


@router.post("/query/stream")
def query_echo_stream(
    payload: QueryRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    filters = RetrievalFilters(
        organization_id=current_user.organization_id,
        department_id=payload.department_id,
        project_id=payload.project_id,
        document_type=payload.document_type,
    )
    gen = stream_rag_query(
        db=db,
        organization_id=current_user.organization_id,
        user_id=current_user.id,
        query=payload.query,
        retrieval_mode=payload.mode,
        top_k=payload.top_k,
        filters=filters,
        conversation_id=payload.conversation_id,
    )
    return StreamingResponse(gen, media_type="text/event-stream")


@router.get("/conversations", response_model=list[ConversationSummary])
def list_conversations(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[Conversation]:
    return (
        db.query(Conversation)
        .filter(
            Conversation.organization_id == current_user.organization_id,
            Conversation.user_id == current_user.id,
        )
        .order_by(Conversation.updated_at.desc())
        .limit(50)
        .all()
    )


@router.get("/conversations/{conversation_id}", response_model=ConversationDetail)
def get_conversation(
    conversation_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ConversationDetail:
    conv = (
        db.query(Conversation)
        .filter(
            Conversation.id == conversation_id,
            Conversation.organization_id == current_user.organization_id,
            Conversation.user_id == current_user.id,
        )
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found.")

    msgs = (
        db.query(Message)
        .filter(Message.conversation_id == conv.id)
        .order_by(Message.created_at.asc())
        .all()
    )
    msg_ids = [m.id for m in msgs]
    cit_map: dict[str, list[dict]] = {}
    if msg_ids:
        cits = db.query(Citation).filter(Citation.message_id.in_(msg_ids)).all()
        for c in cits:
            cit_map.setdefault(c.message_id, []).append(
                {
                    "id": c.id,
                    "document_id": c.document_id,
                    "chunk_id": c.chunk_id,
                    "document_title": c.document_title,
                    "page_number": c.page_number,
                    "section_title": c.section_title,
                    "passage": c.passage,
                    "document_date": c.document_date.date().isoformat() if c.document_date else None,
                    "relevance_score": c.relevance_score,
                }
            )

    return ConversationDetail(
        id=conv.id,
        title=conv.title,
        mode=conv.mode,
        created_at=conv.created_at,
        updated_at=conv.updated_at,
        messages=[
            MessageItem(
                id=m.id,
                role=m.role,
                content=m.content,
                intent=m.intent,
                retrieval_mode=m.retrieval_mode,
                insufficient_evidence=m.insufficient_evidence,
                model_name=m.model_name,
                latency_ms=m.latency_ms,
                created_at=m.created_at,
                citations=cit_map.get(m.id, []),
            )
            for m in msgs
        ],
    )


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_conversation(
    conversation_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    conv = (
        db.query(Conversation)
        .filter(
            Conversation.id == conversation_id,
            Conversation.organization_id == current_user.organization_id,
            Conversation.user_id == current_user.id,
        )
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    db.delete(conv)
    db.commit()

from collections.abc import Generator
from dataclasses import dataclass, field
import json
import re
import time
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models.entities import Citation, Conversation, Message, ModelUsage
from app.rag.context_builder import build_rag_messages
from app.rag.intent import analyze_query
from app.rag.llm_provider import LLMConfigurationError, LLMProvider, get_llm_provider
from app.retrieval.hybrid import retrieve
from app.retrieval.types import RetrievalFilters, RetrievalMode, RetrievedChunk

_CITATION_INDEX_RE = re.compile(r"\[(\d+)\]")
_INSUFFICIENT_MARKERS = (
    "does not contain enough evidence",
    "insufficient evidence",
    "no matching indexed documents",
    "cannot answer reliably",
    "not documented in the provided",
)


@dataclass
class GroundedCitation:
    source_index: int
    chunk_id: str
    document_id: str
    document_title: str
    page_number: Optional[int]
    section_title: Optional[str]
    passage: str
    document_date: Optional[str]
    relevance_score: float


@dataclass
class RAGAnswer:
    conversation_id: str
    message_id: str
    answer: str
    intent: str
    retrieval_mode: RetrievalMode
    insufficient_evidence: bool
    citations: list[GroundedCitation]
    retrieved_chunks: list[RetrievedChunk]
    model_name: str
    provider: str
    retrieval_latency_ms: int
    embedding_latency_ms: int
    llm_latency_ms: int
    total_latency_ms: int
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    query_entities: list[str] = field(default_factory=list)
    query_years: list[str] = field(default_factory=list)


def extract_verified_citations(
    answer_text: str,
    selected_chunks: list[RetrievedChunk],
) -> list[GroundedCitation]:
    """Validate [N] citation markers strictly against retrieved chunks (never fabricates)."""
    indices = sorted({int(m) for m in _CITATION_INDEX_RE.findall(answer_text)})
    verified: list[GroundedCitation] = []
    for idx in indices:
        if 1 <= idx <= len(selected_chunks):
            chunk = selected_chunks[idx - 1]
            verified.append(
                GroundedCitation(
                    source_index=idx,
                    chunk_id=chunk.chunk_id,
                    document_id=chunk.document_id,
                    document_title=chunk.document_title,
                    page_number=chunk.page_number,
                    section_title=chunk.section_title,
                    passage=chunk.content[:600],
                    document_date=chunk.document_date,
                    relevance_score=round(chunk.final_score, 4),
                )
            )
    # If the model answered using context without inline [N] tags, still surface nothing fabricated;
    # callers also receive full retrieved_chunks for the evidence side panel.
    return verified


def _detect_insufficient(answer_text: str, selected_chunks: list[RetrievedChunk]) -> bool:
    if not selected_chunks:
        return True
    lowered = answer_text.lower()
    return any(marker in lowered for marker in _INSUFFICIENT_MARKERS)


def _get_or_create_conversation(
    db: Session,
    organization_id: str,
    user_id: str,
    query: str,
    conversation_id: Optional[str] = None,
    mode: str = "ask",
) -> Conversation:
    if conversation_id:
        conv = (
            db.query(Conversation)
            .filter(
                Conversation.id == conversation_id,
                Conversation.organization_id == organization_id,
                Conversation.user_id == user_id,
            )
            .first()
        )
        if conv is not None:
            return conv
    conv = Conversation(
        organization_id=organization_id,
        user_id=user_id,
        title=query.strip()[:100] or "New Investigation",
        mode=mode,
    )
    db.add(conv)
    db.flush()
    return conv


def _load_history(db: Session, conversation_id: str) -> list[dict[str, str]]:
    msgs = (
        db.query(Message)
        .filter(Message.conversation_id == conversation_id)
        .order_by(Message.created_at.asc())
        .all()
    )
    return [{"role": m.role, "content": m.content} for m in msgs[-6:]]


def _persist_assistant_message(
    db: Session,
    organization_id: str,
    user_id: str,
    conversation: Conversation,
    answer_text: str,
    intent: str,
    retrieval_mode: RetrievalMode,
    insufficient: bool,
    citations: list[GroundedCitation],
    model_name: str,
    provider_name: str,
    llm_latency_ms: int,
    prompt_tokens: int,
    completion_tokens: int,
    total_tokens: int,
    retrieval_latency_ms: int,
    status: str = "success",
    error_message: Optional[str] = None,
) -> Message:
    msg = Message(
        conversation_id=conversation.id,
        organization_id=organization_id,
        role="assistant",
        content=answer_text,
        intent=intent,
        retrieval_mode=retrieval_mode,
        insufficient_evidence=insufficient,
        model_name=model_name,
        latency_ms=llm_latency_ms + retrieval_latency_ms,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        metadata_json={"retrieval_latency_ms": retrieval_latency_ms, "llm_latency_ms": llm_latency_ms},
    )
    db.add(msg)
    db.flush()

    from datetime import datetime, timezone

    for cit in citations:
        doc_dt = None
        if cit.document_date:
            try:
                doc_dt = datetime.strptime(cit.document_date[:10], "%Y-%m-%d").replace(
                    tzinfo=timezone.utc
                )
            except ValueError:
                doc_dt = None
        db.add(
            Citation(
                message_id=msg.id,
                document_id=cit.document_id,
                chunk_id=cit.chunk_id,
                organization_id=organization_id,
                document_title=cit.document_title,
                page_number=cit.page_number,
                section_title=cit.section_title,
                passage=cit.passage,
                document_date=doc_dt,
                relevance_score=cit.relevance_score,
            )
        )

    db.add(
        ModelUsage(
            organization_id=organization_id,
            user_id=user_id,
            operation="chat",
            provider=provider_name,
            model_name=model_name,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=total_tokens,
            latency_ms=llm_latency_ms,
            status=status,
            error_message=error_message,
        )
    )
    db.commit()
    db.refresh(msg)
    return msg


def run_rag_query(
    db: Session,
    organization_id: str,
    user_id: str,
    query: str,
    retrieval_mode: RetrievalMode = "hybrid",
    top_k: int = 6,
    filters: Optional[RetrievalFilters] = None,
    conversation_id: Optional[str] = None,
    llm_provider: Optional[LLMProvider] = None,
) -> RAGAnswer:
    total_start = time.perf_counter()
    provider = llm_provider or get_llm_provider()
    analysis = analyze_query(query)

    effective_filters = filters or RetrievalFilters(organization_id=organization_id)
    effective_filters.organization_id = organization_id

    retrieval = retrieve(
        db=db,
        query=query,
        filters=effective_filters,
        mode=retrieval_mode,
        top_k=top_k,
    )

    conv = _get_or_create_conversation(
        db,
        organization_id=organization_id,
        user_id=user_id,
        query=query,
        conversation_id=conversation_id,
        mode="what_if" if analysis.intent == "what_if_exploration" else "ask",
    )
    history = _load_history(db, conv.id)
    db.add(
        Message(
            conversation_id=conv.id,
            organization_id=organization_id,
            role="user",
            content=query,
            intent=analysis.intent,
            retrieval_mode=retrieval_mode,
        )
    )
    db.flush()

    if not retrieval.chunks:
        answer_text = (
            "The indexed knowledge base currently does not contain matching evidence to answer "
            "this question reliably. Upload relevant documents or broaden your filters."
        )
        msg = _persist_assistant_message(
            db=db,
            organization_id=organization_id,
            user_id=user_id,
            conversation=conv,
            answer_text=answer_text,
            intent=analysis.intent,
            retrieval_mode=retrieval_mode,
            insufficient=True,
            citations=[],
            model_name=provider.model_name,
            provider_name=provider.provider_name,
            llm_latency_ms=0,
            prompt_tokens=0,
            completion_tokens=0,
            total_tokens=0,
            retrieval_latency_ms=retrieval.latency_ms,
        )
        return RAGAnswer(
            conversation_id=conv.id,
            message_id=msg.id,
            answer=answer_text,
            intent=analysis.intent,
            retrieval_mode=retrieval_mode,
            insufficient_evidence=True,
            citations=[],
            retrieved_chunks=[],
            model_name=provider.model_name,
            provider=provider.provider_name,
            retrieval_latency_ms=retrieval.latency_ms,
            embedding_latency_ms=retrieval.embedding_latency_ms,
            llm_latency_ms=0,
            total_latency_ms=int((time.perf_counter() - total_start) * 1000),
            prompt_tokens=0,
            completion_tokens=0,
            total_tokens=0,
            query_entities=analysis.entities,
            query_years=analysis.years,
        )

    messages, built = build_rag_messages(
        query=query,
        chunks=retrieval.chunks,
        intent=analysis.intent,
        history=history,
    )

    llm_resp = provider.generate(messages=messages, temperature=0.2, max_tokens=1500)
    citations = extract_verified_citations(llm_resp.content, built.selected_chunks)
    insufficient = _detect_insufficient(llm_resp.content, built.selected_chunks)

    msg = _persist_assistant_message(
        db=db,
        organization_id=organization_id,
        user_id=user_id,
        conversation=conv,
        answer_text=llm_resp.content,
        intent=analysis.intent,
        retrieval_mode=retrieval_mode,
        insufficient=insufficient,
        citations=citations,
        model_name=llm_resp.model,
        provider_name=llm_resp.provider,
        llm_latency_ms=llm_resp.latency_ms,
        prompt_tokens=llm_resp.prompt_tokens,
        completion_tokens=llm_resp.completion_tokens,
        total_tokens=llm_resp.total_tokens,
        retrieval_latency_ms=retrieval.latency_ms,
    )

    return RAGAnswer(
        conversation_id=conv.id,
        message_id=msg.id,
        answer=llm_resp.content,
        intent=analysis.intent,
        retrieval_mode=retrieval_mode,
        insufficient_evidence=insufficient,
        citations=citations,
        retrieved_chunks=built.selected_chunks,
        model_name=llm_resp.model,
        provider=llm_resp.provider,
        retrieval_latency_ms=retrieval.latency_ms,
        embedding_latency_ms=retrieval.embedding_latency_ms,
        llm_latency_ms=llm_resp.latency_ms,
        total_latency_ms=int((time.perf_counter() - total_start) * 1000),
        prompt_tokens=llm_resp.prompt_tokens,
        completion_tokens=llm_resp.completion_tokens,
        total_tokens=llm_resp.total_tokens,
        query_entities=analysis.entities,
        query_years=analysis.years,
    )


def _sse_event(event: str, payload: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(payload)}\n\n"


def stream_rag_query(
    db: Session,
    organization_id: str,
    user_id: str,
    query: str,
    retrieval_mode: RetrievalMode = "hybrid",
    top_k: int = 6,
    filters: Optional[RetrievalFilters] = None,
    conversation_id: Optional[str] = None,
    llm_provider: Optional[LLMProvider] = None,
) -> Generator[str, None, None]:
    """Yield SSE events: meta -> token* -> citations -> done (or error)."""
    provider = llm_provider or get_llm_provider()
    analysis = analyze_query(query)
    effective_filters = filters or RetrievalFilters(organization_id=organization_id)
    effective_filters.organization_id = organization_id

    retrieval = retrieve(
        db=db,
        query=query,
        filters=effective_filters,
        mode=retrieval_mode,
        top_k=top_k,
    )

    conv = _get_or_create_conversation(
        db,
        organization_id=organization_id,
        user_id=user_id,
        query=query,
        conversation_id=conversation_id,
        mode="what_if" if analysis.intent == "what_if_exploration" else "ask",
    )
    history = _load_history(db, conv.id)
    db.add(
        Message(
            conversation_id=conv.id,
            organization_id=organization_id,
            role="user",
            content=query,
            intent=analysis.intent,
            retrieval_mode=retrieval_mode,
        )
    )
    db.commit()

    yield _sse_event(
        "meta",
        {
            "conversation_id": conv.id,
            "intent": analysis.intent,
            "retrieval_mode": retrieval_mode,
            "retrieval_latency_ms": retrieval.latency_ms,
            "embedding_latency_ms": retrieval.embedding_latency_ms,
            "retrieved_chunks": [
                {
                    "source_index": i + 1,
                    "chunk_id": c.chunk_id,
                    "document_id": c.document_id,
                    "document_title": c.document_title,
                    "page_number": c.page_number,
                    "section_title": c.section_title,
                    "document_date": c.document_date,
                    "content": c.content[:600],
                    "final_score": round(c.final_score, 4),
                }
                for i, c in enumerate(retrieval.chunks)
            ],
        },
    )

    if not retrieval.chunks:
        empty_msg = (
            "The indexed knowledge base currently does not contain matching evidence to answer "
            "this question reliably."
        )
        yield _sse_event("token", {"text": empty_msg})
        msg = _persist_assistant_message(
            db=db,
            organization_id=organization_id,
            user_id=user_id,
            conversation=conv,
            answer_text=empty_msg,
            intent=analysis.intent,
            retrieval_mode=retrieval_mode,
            insufficient=True,
            citations=[],
            model_name=provider.model_name,
            provider_name=provider.provider_name,
            llm_latency_ms=0,
            prompt_tokens=0,
            completion_tokens=0,
            total_tokens=0,
            retrieval_latency_ms=retrieval.latency_ms,
        )
        yield _sse_event("citations", {"items": []})
        yield _sse_event("done", {"message_id": msg.id, "insufficient_evidence": True})
        return

    messages, built = build_rag_messages(
        query=query,
        chunks=retrieval.chunks,
        intent=analysis.intent,
        history=history,
    )

    start_llm = time.perf_counter()
    parts: list[str] = []
    try:
        for delta in provider.stream(messages=messages, temperature=0.2, max_tokens=1500):
            parts.append(delta)
            yield _sse_event("token", {"text": delta})
    except LLMConfigurationError as exc:
        yield _sse_event("error", {"detail": str(exc)})
        return
    except Exception as exc:
        yield _sse_event("error", {"detail": f"LLM streaming error: {exc}"})
        return

    llm_ms = int((time.perf_counter() - start_llm) * 1000)
    full_answer = "".join(parts)
    citations = extract_verified_citations(full_answer, built.selected_chunks)
    insufficient = _detect_insufficient(full_answer, built.selected_chunks)

    msg = _persist_assistant_message(
        db=db,
        organization_id=organization_id,
        user_id=user_id,
        conversation=conv,
        answer_text=full_answer,
        intent=analysis.intent,
        retrieval_mode=retrieval_mode,
        insufficient=insufficient,
        citations=citations,
        model_name=provider.model_name,
        provider_name=provider.provider_name,
        llm_latency_ms=llm_ms,
        prompt_tokens=0,
        completion_tokens=0,
        total_tokens=0,
        retrieval_latency_ms=retrieval.latency_ms,
    )

    yield _sse_event(
        "citations",
        {
            "items": [
                {
                    "source_index": c.source_index,
                    "chunk_id": c.chunk_id,
                    "document_id": c.document_id,
                    "document_title": c.document_title,
                    "page_number": c.page_number,
                    "section_title": c.section_title,
                    "passage": c.passage,
                    "document_date": c.document_date,
                    "relevance_score": c.relevance_score,
                }
                for c in citations
            ]
        },
    )
    yield _sse_event(
        "done",
        {
            "message_id": msg.id,
            "insufficient_evidence": insufficient,
            "llm_latency_ms": llm_ms,
        },
    )

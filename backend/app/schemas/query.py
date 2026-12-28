from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field

RetrievalModeLiteral = Literal["dense", "bm25", "hybrid", "hybrid_rerank"]


class RetrieveRequest(BaseModel):
    query: str = Field(..., min_length=2, max_length=2000)
    mode: RetrievalModeLiteral = "hybrid"
    top_k: int = Field(6, ge=1, le=25)
    department_id: Optional[str] = None
    project_id: Optional[str] = None
    document_type: Optional[str] = None


class RetrievedChunkResponse(BaseModel):
    chunk_id: str
    document_id: str
    document_title: str
    content: str
    page_number: Optional[int]
    section_title: Optional[str]
    heading_path: Optional[str]
    source_location: Optional[str]
    document_date: Optional[str]
    document_type: Optional[str]
    dense_score: Optional[float]
    bm25_score: Optional[float]
    rrf_score: Optional[float]
    rerank_score: Optional[float]
    final_score: float


class RetrieveResponse(BaseModel):
    query: str
    mode: RetrievalModeLiteral
    latency_ms: int
    embedding_latency_ms: int
    rerank_applied: bool
    candidates_considered: int
    items: list[RetrievedChunkResponse]


class QueryRequest(BaseModel):
    query: str = Field(..., min_length=2, max_length=2000)
    mode: RetrievalModeLiteral = "hybrid"
    top_k: int = Field(6, ge=1, le=20)
    conversation_id: Optional[str] = None
    department_id: Optional[str] = None
    project_id: Optional[str] = None
    document_type: Optional[str] = None


class CitationResponse(BaseModel):
    source_index: int
    chunk_id: str
    document_id: str
    document_title: str
    page_number: Optional[int]
    section_title: Optional[str]
    passage: str
    document_date: Optional[str]
    relevance_score: float


class QueryResponse(BaseModel):
    conversation_id: str
    message_id: str
    answer: str
    intent: str
    retrieval_mode: RetrievalModeLiteral
    insufficient_evidence: bool
    citations: list[CitationResponse]
    retrieved_chunks: list[RetrievedChunkResponse]
    model_name: str
    provider: str
    retrieval_latency_ms: int
    embedding_latency_ms: int
    llm_latency_ms: int
    total_latency_ms: int
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    query_entities: list[str]
    query_years: list[str]


class ConversationSummary(BaseModel):
    id: str
    title: str
    mode: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class MessageItem(BaseModel):
    id: str
    role: str
    content: str
    intent: Optional[str]
    retrieval_mode: Optional[str]
    insufficient_evidence: bool
    model_name: Optional[str]
    latency_ms: Optional[int]
    created_at: datetime
    citations: list[dict] = []


class ConversationDetail(ConversationSummary):
    messages: list[MessageItem]

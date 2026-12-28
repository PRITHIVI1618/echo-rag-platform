from dataclasses import dataclass, field
from typing import Any, Literal, Optional

RetrievalMode = Literal["dense", "bm25", "hybrid", "hybrid_rerank"]


@dataclass
class RetrievalFilters:
    organization_id: str
    department_id: Optional[str] = None
    project_id: Optional[str] = None
    document_type: Optional[str] = None
    document_ids: Optional[list[str]] = None


@dataclass
class RetrievedChunk:
    chunk_id: str
    document_id: str
    document_title: str
    content: str
    page_number: Optional[int] = None
    section_title: Optional[str] = None
    heading_path: Optional[str] = None
    source_location: Optional[str] = None
    document_date: Optional[str] = None
    document_type: Optional[str] = None
    chunk_index: int = 0
    dense_score: Optional[float] = None
    bm25_score: Optional[float] = None
    rrf_score: Optional[float] = None
    rerank_score: Optional[float] = None
    final_score: float = 0.0
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class RetrievalResult:
    query: str
    mode: RetrievalMode
    chunks: list[RetrievedChunk]
    latency_ms: int
    embedding_latency_ms: int = 0
    rerank_applied: bool = False
    candidates_considered: int = 0

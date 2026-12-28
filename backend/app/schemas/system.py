from typing import Any

from pydantic import BaseModel


class HealthResponse(BaseModel):
    app: str
    environment: str
    status: str
    database: dict[str, Any]
    qdrant: dict[str, Any]
    embeddings: dict[str, Any]
    llm: dict[str, Any]


class DashboardMetricsResponse(BaseModel):
    total_documents: int
    indexed_documents: int
    processing_documents: int
    failed_documents: int
    total_chunks: int
    historical_incidents: int
    discovered_relationships: int
    unresolved_contradictions: int
    knowledge_gaps: int
    conversations_count: int
    recent_documents: list[dict[str, Any]]
    status_breakdown: dict[str, int]

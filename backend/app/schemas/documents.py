from datetime import datetime
from typing import Any, Optional

from pydantic import BaseModel, Field


class DepartmentCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=160)
    code: Optional[str] = Field(None, max_length=40)
    description: Optional[str] = None


class DepartmentResponse(BaseModel):
    id: str
    name: str
    code: Optional[str]
    description: Optional[str]
    created_at: datetime

    model_config = {"from_attributes": True}


class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=200)
    code: Optional[str] = Field(None, max_length=40)
    department_id: Optional[str] = None
    status: str = "active"
    description: Optional[str] = None


class ProjectResponse(BaseModel):
    id: str
    name: str
    code: Optional[str]
    department_id: Optional[str]
    status: str
    description: Optional[str]
    created_at: datetime

    model_config = {"from_attributes": True}


class DocumentVersionResponse(BaseModel):
    id: str
    version_number: int
    sha256_hash: str
    change_summary: Optional[str]
    created_at: datetime

    model_config = {"from_attributes": True}


class DocumentSummaryResponse(BaseModel):
    id: str
    title: str
    filename: str
    file_extension: str
    file_size_bytes: int
    document_type: str
    author: Optional[str]
    department_id: Optional[str]
    project_id: Optional[str]
    document_date: Optional[datetime]
    page_count: Optional[int]
    status: str
    error_message: Optional[str]
    current_version: int
    chunk_count: int = 0
    created_at: datetime
    updated_at: datetime


class DocumentDetailResponse(DocumentSummaryResponse):
    sha256_hash: str
    mime_type: Optional[str]
    metadata_json: dict[str, Any]
    versions: list[DocumentVersionResponse] = []


class DocumentChunkResponse(BaseModel):
    id: str
    chunk_index: int
    version_number: int
    content: str
    token_count: int
    page_number: Optional[int]
    section_title: Optional[str]
    heading_path: Optional[str]
    source_location: Optional[str]
    embedding_model: Optional[str]
    vector_dimension: Optional[int]
    metadata_json: dict[str, Any]

    model_config = {"from_attributes": True}


class DocumentListResponse(BaseModel):
    items: list[DocumentSummaryResponse]
    total: int
    limit: int
    offset: int


class DocumentChunksListResponse(BaseModel):
    document_id: str
    items: list[DocumentChunkResponse]
    total: int
    limit: int
    offset: int

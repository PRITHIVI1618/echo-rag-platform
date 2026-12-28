from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.ingestion.pipeline import delete_document_vectors, process_document
from app.ingestion.validator import (
    ALLOWED_DOCUMENT_TYPES,
    FileValidationError,
    sanitize_filename,
    validate_upload,
)
from app.models.entities import (
    AuditLog,
    Department,
    Document,
    DocumentChunk,
    DocumentVersion,
    Project,
    User,
)
from app.schemas.documents import (
    DepartmentCreate,
    DepartmentResponse,
    DocumentChunkResponse,
    DocumentChunksListResponse,
    DocumentDetailResponse,
    DocumentListResponse,
    DocumentSummaryResponse,
    DocumentVersionResponse,
    ProjectCreate,
    ProjectResponse,
)
from app.security.auth import get_current_user

router = APIRouter(tags=["Documents"])


def _doc_to_summary(doc: Document, chunk_count: int) -> DocumentSummaryResponse:
    return DocumentSummaryResponse(
        id=doc.id,
        title=doc.title,
        filename=doc.filename,
        file_extension=doc.file_extension,
        file_size_bytes=doc.file_size_bytes,
        document_type=doc.document_type,
        author=doc.author,
        department_id=doc.department_id,
        project_id=doc.project_id,
        document_date=doc.document_date,
        page_count=doc.page_count,
        status=doc.status,
        error_message=doc.error_message,
        current_version=doc.current_version,
        chunk_count=chunk_count,
        created_at=doc.created_at,
        updated_at=doc.updated_at,
    )


def _parse_date(raw: Optional[str]) -> Optional[datetime]:
    if not raw or not raw.strip():
        return None
    text = raw.strip()
    try:
        if len(text) == 10:
            return datetime.strptime(text, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        return datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid document_date '{raw}'. Use YYYY-MM-DD or ISO-8601 format.",
        ) from exc


# --- Departments & Projects ---

@router.get("/departments", response_model=list[DepartmentResponse])
def list_departments(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[Department]:
    return (
        db.query(Department)
        .filter(Department.organization_id == current_user.organization_id)
        .order_by(Department.name.asc())
        .all()
    )


@router.post("/departments", response_model=DepartmentResponse, status_code=status.HTTP_201_CREATED)
def create_department(
    payload: DepartmentCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Department:
    exists = (
        db.query(Department)
        .filter(
            Department.organization_id == current_user.organization_id,
            Department.name == payload.name.strip(),
        )
        .first()
    )
    if exists:
        raise HTTPException(status_code=409, detail="Department with this name already exists.")
    dept = Department(
        organization_id=current_user.organization_id,
        name=payload.name.strip(),
        code=payload.code,
        description=payload.description,
    )
    db.add(dept)
    db.commit()
    db.refresh(dept)
    return dept


@router.get("/projects", response_model=list[ProjectResponse])
def list_projects(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[Project]:
    return (
        db.query(Project)
        .filter(Project.organization_id == current_user.organization_id)
        .order_by(Project.name.asc())
        .all()
    )


@router.post("/projects", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Project:
    exists = (
        db.query(Project)
        .filter(
            Project.organization_id == current_user.organization_id,
            Project.name == payload.name.strip(),
        )
        .first()
    )
    if exists:
        raise HTTPException(status_code=409, detail="Project with this name already exists.")
    if payload.department_id:
        dept = (
            db.query(Department)
            .filter(
                Department.id == payload.department_id,
                Department.organization_id == current_user.organization_id,
            )
            .first()
        )
        if not dept:
            raise HTTPException(status_code=404, detail="Department not found in your organization.")
    proj = Project(
        organization_id=current_user.organization_id,
        department_id=payload.department_id,
        name=payload.name.strip(),
        code=payload.code,
        status=payload.status,
        description=payload.description,
    )
    db.add(proj)
    db.commit()
    db.refresh(proj)
    return proj


# --- Documents ---

@router.post("/documents/upload", response_model=DocumentDetailResponse, status_code=status.HTTP_201_CREATED)
async def upload_document(
    file: UploadFile = File(...),
    title: Optional[str] = Form(None),
    document_type: str = Form("other"),
    department_id: Optional[str] = Form(None),
    project_id: Optional[str] = Form(None),
    author: Optional[str] = Form(None),
    document_date: Optional[str] = Form(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentDetailResponse:
    settings = get_settings()
    if document_type not in ALLOWED_DOCUMENT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid document_type '{document_type}'. Allowed: {', '.join(sorted(ALLOWED_DOCUMENT_TYPES))}.",
        )

    content = await file.read()
    try:
        ext, sha256_hash = validate_upload(
            file.filename or "",
            content,
            max_size_mb=settings.max_upload_size_mb,
        )
    except FileValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    # Duplicate content check within same organization
    duplicate = (
        db.query(Document)
        .filter(
            Document.organization_id == current_user.organization_id,
            Document.sha256_hash == sha256_hash,
        )
        .first()
    )
    if duplicate:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Duplicate document detected. Identical content already exists as '{duplicate.title}' (id={duplicate.id}).",
        )

    if department_id:
        dept = (
            db.query(Department)
            .filter(
                Department.id == department_id,
                Department.organization_id == current_user.organization_id,
            )
            .first()
        )
        if not dept:
            raise HTTPException(status_code=404, detail="Department not found.")
    if project_id:
        proj = (
            db.query(Project)
            .filter(
                Project.id == project_id,
                Project.organization_id == current_user.organization_id,
            )
            .first()
        )
        if not proj:
            raise HTTPException(status_code=404, detail="Project not found.")

    safe_name = sanitize_filename(file.filename or f"upload{ext}")
    org_dir = Path(settings.upload_dir) / current_user.organization_id
    org_dir.mkdir(parents=True, exist_ok=True)
    stored_name = f"{uuid.uuid4().hex}_{safe_name}"
    storage_path = org_dir / stored_name
    storage_path.write_bytes(content)

    doc = Document(
        organization_id=current_user.organization_id,
        department_id=department_id or None,
        project_id=project_id or None,
        uploaded_by=current_user.id,
        title=(title.strip() if title and title.strip() else safe_name),
        filename=safe_name,
        file_extension=ext,
        mime_type=file.content_type,
        file_size_bytes=len(content),
        sha256_hash=sha256_hash,
        storage_path=str(storage_path),
        document_type=document_type,
        author=author.strip() if author and author.strip() else None,
        document_date=_parse_date(document_date),
        status="uploaded",
        current_version=1,
    )
    db.add(doc)
    db.flush()

    db.add(
        DocumentVersion(
            document_id=doc.id,
            organization_id=current_user.organization_id,
            version_number=1,
            sha256_hash=sha256_hash,
            storage_path=str(storage_path),
            change_summary="Initial upload",
            created_by=current_user.id,
        )
    )
    db.add(
        AuditLog(
            organization_id=current_user.organization_id,
            user_id=current_user.id,
            action="document.uploaded",
            resource_type="document",
            resource_id=doc.id,
            details_json={"filename": safe_name, "size_bytes": len(content)},
        )
    )
    db.commit()
    db.refresh(doc)

    # Run ingestion pipeline synchronously so the API returns the actual indexed/failed state
    doc = process_document(db, doc, actor_user_id=current_user.id)
    chunk_count = (
        db.query(func.count(DocumentChunk.id))
        .filter(DocumentChunk.document_id == doc.id)
        .scalar()
        or 0
    )
    versions = (
        db.query(DocumentVersion)
        .filter(DocumentVersion.document_id == doc.id)
        .order_by(DocumentVersion.version_number.desc())
        .all()
    )
    return DocumentDetailResponse(
        **_doc_to_summary(doc, chunk_count).model_dump(),
        sha256_hash=doc.sha256_hash,
        mime_type=doc.mime_type,
        metadata_json=doc.metadata_json or {},
        versions=[DocumentVersionResponse.model_validate(v) for v in versions],
    )


@router.get("/documents", response_model=DocumentListResponse)
def list_documents(
    status_filter: Optional[str] = Query(None, alias="status"),
    document_type: Optional[str] = Query(None),
    department_id: Optional[str] = Query(None),
    project_id: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentListResponse:
    query = db.query(Document).filter(Document.organization_id == current_user.organization_id)
    if status_filter:
        query = query.filter(Document.status == status_filter)
    if document_type:
        query = query.filter(Document.document_type == document_type)
    if department_id:
        query = query.filter(Document.department_id == department_id)
    if project_id:
        query = query.filter(Document.project_id == project_id)
    if search and search.strip():
        like = f"%{search.strip()}%"
        query = query.filter(Document.title.ilike(like) | Document.filename.ilike(like))

    total = query.count()
    docs = query.order_by(Document.created_at.desc()).offset(offset).limit(limit).all()

    doc_ids = [d.id for d in docs]
    counts: dict[str, int] = {}
    if doc_ids:
        rows = (
            db.query(DocumentChunk.document_id, func.count(DocumentChunk.id))
            .filter(
                DocumentChunk.organization_id == current_user.organization_id,
                DocumentChunk.document_id.in_(doc_ids),
            )
            .group_by(DocumentChunk.document_id)
            .all()
        )
        counts = {doc_id: cnt for doc_id, cnt in rows}

    return DocumentListResponse(
        items=[_doc_to_summary(d, counts.get(d.id, 0)) for d in docs],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/documents/{document_id}", response_model=DocumentDetailResponse)
def get_document(
    document_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentDetailResponse:
    doc = (
        db.query(Document)
        .filter(
            Document.id == document_id,
            Document.organization_id == current_user.organization_id,
        )
        .first()
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")

    chunk_count = (
        db.query(func.count(DocumentChunk.id))
        .filter(DocumentChunk.document_id == doc.id)
        .scalar()
        or 0
    )
    versions = (
        db.query(DocumentVersion)
        .filter(DocumentVersion.document_id == doc.id)
        .order_by(DocumentVersion.version_number.desc())
        .all()
    )
    return DocumentDetailResponse(
        **_doc_to_summary(doc, chunk_count).model_dump(),
        sha256_hash=doc.sha256_hash,
        mime_type=doc.mime_type,
        metadata_json=doc.metadata_json or {},
        versions=[DocumentVersionResponse.model_validate(v) for v in versions],
    )


@router.get("/documents/{document_id}/chunks", response_model=DocumentChunksListResponse)
def list_document_chunks(
    document_id: str,
    search: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentChunksListResponse:
    doc = (
        db.query(Document)
        .filter(
            Document.id == document_id,
            Document.organization_id == current_user.organization_id,
        )
        .first()
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")

    query = db.query(DocumentChunk).filter(
        DocumentChunk.document_id == doc.id,
        DocumentChunk.organization_id == current_user.organization_id,
    )
    if search and search.strip():
        like = f"%{search.strip()}%"
        query = query.filter(
            DocumentChunk.content.ilike(like) | DocumentChunk.section_title.ilike(like)
        )

    total = query.count()
    items = query.order_by(DocumentChunk.chunk_index.asc()).offset(offset).limit(limit).all()
    return DocumentChunksListResponse(
        document_id=doc.id,
        items=[DocumentChunkResponse.model_validate(c) for c in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.post("/documents/{document_id}/reindex", response_model=DocumentDetailResponse)
def reindex_document(
    document_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentDetailResponse:
    doc = (
        db.query(Document)
        .filter(
            Document.id == document_id,
            Document.organization_id == current_user.organization_id,
        )
        .first()
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")

    doc = process_document(db, doc, actor_user_id=current_user.id)
    chunk_count = (
        db.query(func.count(DocumentChunk.id))
        .filter(DocumentChunk.document_id == doc.id)
        .scalar()
        or 0
    )
    versions = (
        db.query(DocumentVersion)
        .filter(DocumentVersion.document_id == doc.id)
        .order_by(DocumentVersion.version_number.desc())
        .all()
    )
    return DocumentDetailResponse(
        **_doc_to_summary(doc, chunk_count).model_dump(),
        sha256_hash=doc.sha256_hash,
        mime_type=doc.mime_type,
        metadata_json=doc.metadata_json or {},
        versions=[DocumentVersionResponse.model_validate(v) for v in versions],
    )


@router.delete("/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(
    document_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    doc = (
        db.query(Document)
        .filter(
            Document.id == document_id,
            Document.organization_id == current_user.organization_id,
        )
        .first()
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")

    storage_path = Path(doc.storage_path)
    title = doc.title
    delete_document_vectors(doc.id, current_user.organization_id)
    db.delete(doc)
    db.add(
        AuditLog(
            organization_id=current_user.organization_id,
            user_id=current_user.id,
            action="document.deleted",
            resource_type="document",
            resource_id=document_id,
            details_json={"title": title},
        )
    )
    db.commit()
    try:
        if storage_path.exists():
            storage_path.unlink()
    except OSError:
        pass

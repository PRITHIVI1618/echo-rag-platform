from fastapi import APIRouter

from app.core.config import get_settings
from app.core.database import check_db_health
from app.core.qdrant import check_qdrant_health
from app.embeddings.service import get_embedding_service
from app.rag.llm_provider import get_llm_provider
from app.schemas.system import HealthResponse

router = APIRouter(tags=["System"])


@router.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    settings = get_settings()
    db_status = check_db_health()
    qdrant_status = check_qdrant_health()
    emb_service = get_embedding_service()
    llm_provider = get_llm_provider()

    overall = "ok"
    if db_status.get("status") != "ok" or qdrant_status.get("status") != "ok":
        overall = "degraded"

    return HealthResponse(
        app=settings.app_name,
        environment=settings.app_env,
        status=overall,
        database=db_status,
        qdrant=qdrant_status,
        embeddings={
            "model": emb_service.model_name,
            "loaded": emb_service.is_loaded,
            "reranker_enabled": settings.reranker_enabled,
            "reranker_model": settings.reranker_model,
        },
        llm={
            "provider": llm_provider.provider_name,
            "model": llm_provider.model_name,
            "configured": llm_provider.is_configured(),
        },
    )

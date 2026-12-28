import logging
from pathlib import Path
from typing import Optional

from qdrant_client import QdrantClient
from qdrant_client.models import Distance, PayloadSchemaType, VectorParams

from app.core.config import get_settings

logger = logging.getLogger(__name__)

_qdrant_client: Optional[QdrantClient] = None


def get_qdrant_client() -> QdrantClient:
    global _qdrant_client
    if _qdrant_client is not None:
        return _qdrant_client

    settings = get_settings()
    if settings.qdrant_mode.lower() == "local" or not settings.qdrant_url.strip():
        local_path = Path(settings.qdrant_local_path)
        local_path.mkdir(parents=True, exist_ok=True)
        logger.info("Initializing Qdrant in local persistent mode at %s", local_path)
        _qdrant_client = QdrantClient(path=str(local_path))
    else:
        kwargs = {"url": settings.qdrant_url, "timeout": 10}
        if settings.qdrant_api_key:
            kwargs["api_key"] = settings.qdrant_api_key
        logger.info("Connecting to Qdrant server at %s", settings.qdrant_url)
        _qdrant_client = QdrantClient(**kwargs)
    return _qdrant_client


def ensure_collection(vector_size: int, model_name: Optional[str] = None) -> dict:
    """Create the Qdrant collection if missing and enforce dimension compatibility."""
    settings = get_settings()
    client = get_qdrant_client()
    name = settings.qdrant_collection
    expected_model = model_name or settings.embedding_model

    exists = client.collection_exists(name)
    if not exists:
        client.create_collection(
            collection_name=name,
            vectors_config=VectorParams(size=vector_size, distance=Distance.COSINE),
        )
        # Create payload indexes for fast org/metadata filtering (server mode supports this cleanly)
        for field_name, schema_type in [
            ("organization_id", PayloadSchemaType.KEYWORD),
            ("document_id", PayloadSchemaType.KEYWORD),
            ("department_id", PayloadSchemaType.KEYWORD),
            ("project_id", PayloadSchemaType.KEYWORD),
            ("document_type", PayloadSchemaType.KEYWORD),
            ("embedding_model", PayloadSchemaType.KEYWORD),
        ]:
            try:
                client.create_payload_index(
                    collection_name=name,
                    field_name=field_name,
                    field_schema=schema_type,
                )
            except Exception:
                # Local embedded mode may not require explicit payload indexes
                pass
        return {
            "collection": name,
            "created": True,
            "vector_size": vector_size,
            "embedding_model": expected_model,
        }

    info = client.get_collection(name)
    existing_size = info.config.params.vectors.size  # type: ignore[union-attr]
    if existing_size != vector_size:
        raise ValueError(
            f"Incompatible embedding dimension for Qdrant collection '{name}': "
            f"collection expects {existing_size}, model '{expected_model}' produces {vector_size}."
        )
    return {
        "collection": name,
        "created": False,
        "vector_size": existing_size,
        "points_count": info.points_count or 0,
        "embedding_model": expected_model,
    }


def check_qdrant_health() -> dict:
    settings = get_settings()
    try:
        client = get_qdrant_client()
        collections = client.get_collections()
        names = [c.name for c in collections.collections]
        result = {
            "status": "ok",
            "mode": settings.qdrant_mode,
            "collection": settings.qdrant_collection,
            "collection_exists": settings.qdrant_collection in names,
            "collections_count": len(names),
        }
        if settings.qdrant_collection in names:
            info = client.get_collection(settings.qdrant_collection)
            result["points_count"] = info.points_count or 0
            result["vector_size"] = info.config.params.vectors.size  # type: ignore[union-attr]
        return result
    except Exception as exc:
        return {"status": "error", "mode": settings.qdrant_mode, "error": str(exc)}


def reset_qdrant_client() -> None:
    global _qdrant_client
    if _qdrant_client is not None:
        try:
            _qdrant_client.close()
        except Exception:
            pass
    _qdrant_client = None

from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(PROJECT_ROOT / ".env"), ".env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # Application
    app_name: str = "ECHO"
    app_env: str = "development"
    log_level: str = "INFO"
    api_prefix: str = "/api/v1"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Cloud LLM (Groq API)
    groq_api_key: str = ""
    groq_model: str = "llama-3.3-70b-versatile"
    groq_timeout_seconds: int = 60
    groq_max_retries: int = 3

    # Relational Database
    database_url: str = "postgresql+psycopg://echo:echo_dev_password@localhost:5432/echo"

    # Vector Database (Qdrant)
    qdrant_url: str = "http://localhost:6333"
    qdrant_api_key: str = ""
    qdrant_collection: str = "echo_chunks"
    qdrant_mode: str = "server"  # "server" or "local"
    qdrant_local_path: str = "./data/qdrant"

    # Security
    jwt_secret_key: str = "dev-only-insecure-secret-change-me-in-production"
    jwt_algorithm: str = "HS256"
    jwt_access_token_expire_minutes: int = 120

    # Local Embeddings & Reranking
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    embedding_batch_size: int = 32
    reranker_enabled: bool = False
    reranker_model: str = "BAAI/bge-reranker-base"

    # Storage & Ingestion
    upload_dir: str = "./data/uploads"
    max_upload_size_mb: int = 25
    chunk_size: int = 750
    chunk_overlap: int = 120

    # Retrieval
    retrieval_top_k: int = 8
    retrieval_candidate_k: int = 24
    rrf_k: int = 60

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def groq_configured(self) -> bool:
        return bool(self.groq_api_key and self.groq_api_key.strip() and not self.groq_api_key.startswith("your-"))


@lru_cache
def get_settings() -> Settings:
    return Settings()

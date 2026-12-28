from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import auth, dashboard, documents, health, query
from app.core.config import get_settings
from app.core.database import init_db
from app.core.logging import configure_logging

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    configure_logging(settings.log_level)
    logger.info("Starting %s backend (env=%s)", settings.app_name, settings.app_env)
    try:
        init_db()
        logger.info("Database schema verified.")
    except Exception as exc:
        logger.warning("Database initialization deferred (service may be unavailable): %s", exc)
    yield
    logger.info("Shutting down %s backend.", settings.app_name)


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="ECHO — Enterprise Context and Historical Observations",
        description=(
            "Evidence-grounded institutional memory intelligence platform using "
            "Groq Cloud LLM + local Sentence Transformers embeddings + hybrid Qdrant/BM25 retrieval."
        ),
        version="0.1.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    api_prefix = settings.api_prefix
    app.include_router(health.router, prefix=api_prefix)
    app.include_router(auth.router, prefix=api_prefix)
    app.include_router(dashboard.router, prefix=api_prefix)
    app.include_router(documents.router, prefix=api_prefix)
    app.include_router(query.router, prefix=api_prefix)

    @app.get("/")
    def root():
        return {
            "service": settings.app_name,
            "version": "0.1.0",
            "docs": "/docs",
            "health": f"{api_prefix}/health",
        }

    return app


app = create_app()

"""Minimal Python ML sidecar for ECHO.

Python is used here ONLY for local Sentence Transformers embedding generation
(BAAI/bge-small-en-v1.5) and optional cross-encoder reranking (BAAI/bge-reranker-base),
which rely on PyTorch/HuggingFace weights that are best run natively in Python.
All API routing, auth, database, retrieval, RRF, RAG, Groq LLM, and UI live in JS/TS.
"""
import os
import time
from typing import List, Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL", "BAAI/bge-small-en-v1.5")
RERANKER_MODEL = os.getenv("RERANKER_MODEL", "BAAI/bge-reranker-base")
RERANKER_ENABLED = os.getenv("RERANKER_ENABLED", "false").lower() == "true"

app = FastAPI(title="ECHO Minimal Python ML Sidecar", version="1.0.0")

_embedder = None
_embed_dim: Optional[int] = None
_reranker = None


def _get_embedder():
    global _embedder, _embed_dim
    if _embedder is None:
        from sentence_transformers import SentenceTransformer

        _embedder = SentenceTransformer(EMBEDDING_MODEL)
        if hasattr(_embedder, "get_embedding_dimension"):
            _embed_dim = int(_embedder.get_embedding_dimension())
        else:
            _embed_dim = int(_embedder.get_sentence_embedding_dimension())
    return _embedder, _embed_dim


class EmbedRequest(BaseModel):
    texts: List[str]
    is_query: bool = False


class RerankRequest(BaseModel):
    query: str
    passages: List[str]


@app.get("/health")
def health():
    return {
        "status": "ok",
        "embedding_model": EMBEDDING_MODEL,
        "embedding_loaded": _embedder is not None,
        "embedding_dimension": _embed_dim,
        "reranker_enabled": RERANKER_ENABLED,
        "reranker_model": RERANKER_MODEL,
    }


@app.post("/embed")
def embed(req: EmbedRequest):
    if not req.texts:
        return {"model": EMBEDDING_MODEL, "dimension": _embed_dim or 384, "vectors": [], "latency_ms": 0}
    start = time.perf_counter()
    model, dim = _get_embedder()
    inputs = req.texts
    if req.is_query and "bge-" in EMBEDDING_MODEL.lower():
        inputs = [f"Represent this sentence for searching relevant passages: {t}" for t in req.texts]
    vecs = model.encode(inputs, normalize_embeddings=True, show_progress_bar=False)
    elapsed_ms = int((time.perf_counter() - start) * 1000)
    return {
        "model": EMBEDDING_MODEL,
        "dimension": dim,
        "vectors": [[float(x) for x in v.tolist()] for v in vecs],
        "latency_ms": elapsed_ms,
    }


@app.post("/rerank")
def rerank(req: RerankRequest):
    global _reranker
    if not RERANKER_ENABLED:
        return {"enabled": False, "scores": [0.0 for _ in req.passages]}
    if not req.passages:
        return {"enabled": True, "scores": []}
    try:
        if _reranker is None:
            from sentence_transformers import CrossEncoder

            _reranker = CrossEncoder(RERANKER_MODEL)
        scores = _reranker.predict([(req.query, p) for p in req.passages])
        return {"enabled": True, "scores": [float(s) for s in scores]}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Rerank failed: {exc}") from exc

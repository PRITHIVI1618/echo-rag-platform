import hashlib
import logging
import time
from typing import Optional

from app.core.config import get_settings

logger = logging.getLogger(__name__)


class EmbeddingService:
    """Local Sentence Transformers embedding service (zero paid APIs)."""

    def __init__(self, model_name: Optional[str] = None, batch_size: Optional[int] = None) -> None:
        settings = get_settings()
        self.model_name = model_name or settings.embedding_model
        self.batch_size = batch_size or settings.embedding_batch_size
        self._model = None
        self._dimension: Optional[int] = None
        self._cache: dict[str, list[float]] = {}

    def _load_model(self):
        if self._model is None:
            from sentence_transformers import SentenceTransformer

            start = time.perf_counter()
            logger.info("Loading local embedding model: %s", self.model_name)
            self._model = SentenceTransformer(self.model_name)
            if hasattr(self._model, "get_embedding_dimension"):
                self._dimension = int(self._model.get_embedding_dimension())
            else:
                self._dimension = int(self._model.get_sentence_embedding_dimension())
            elapsed_ms = int((time.perf_counter() - start) * 1000)
            logger.info(
                "Loaded embedding model %s (dim=%d) in %d ms",
                self.model_name,
                self._dimension,
                elapsed_ms,
            )
        return self._model

    @property
    def dimension(self) -> int:
        if self._dimension is None:
            self._load_model()
        assert self._dimension is not None
        return self._dimension

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    @staticmethod
    def _hash_text(text: str, model_name: str) -> str:
        return hashlib.sha256(f"{model_name}::{text}".encode("utf-8")).hexdigest()

    def embed_texts(self, texts: list[str], use_cache: bool = True) -> list[list[float]]:
        if not texts:
            return []
        model = self._load_model()
        results: list[Optional[list[float]]] = [None] * len(texts)
        to_encode: list[str] = []
        to_encode_indices: list[int] = []
        to_encode_keys: list[str] = []

        for idx, text in enumerate(texts):
            key = self._hash_text(text, self.model_name)
            if use_cache and key in self._cache:
                results[idx] = self._cache[key]
            else:
                to_encode.append(text)
                to_encode_indices.append(idx)
                to_encode_keys.append(key)

        if to_encode:
            vectors = model.encode(
                to_encode,
                batch_size=self.batch_size,
                normalize_embeddings=True,
                show_progress_bar=False,
            )
            for idx, key, vec in zip(to_encode_indices, to_encode_keys, vectors):
                vec_list = [float(x) for x in vec.tolist()]
                results[idx] = vec_list
                if use_cache:
                    self._cache[key] = vec_list

        return [r for r in results if r is not None]

    def embed_query(self, query: str) -> list[float]:
        # BGE models perform slightly better with the query instruction prefix
        if "bge-" in self.model_name.lower():
            query = f"Represent this sentence for searching relevant passages: {query}"
        return self.embed_texts([query], use_cache=False)[0]


_embedding_service: Optional[EmbeddingService] = None


def get_embedding_service() -> EmbeddingService:
    global _embedding_service
    if _embedding_service is None:
        _embedding_service = EmbeddingService()
    return _embedding_service

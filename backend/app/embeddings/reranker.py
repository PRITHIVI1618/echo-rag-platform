import logging
import time
from typing import Optional

from app.core.config import get_settings

logger = logging.getLogger(__name__)


class CrossEncoderReranker:
    """Optional local cross-encoder reranker (zero paid APIs)."""

    def __init__(self, model_name: Optional[str] = None, enabled: Optional[bool] = None) -> None:
        settings = get_settings()
        self.model_name = model_name or settings.reranker_model
        self.enabled = settings.reranker_enabled if enabled is None else enabled
        self._model = None

    def _load_model(self):
        if self._model is None:
            from sentence_transformers import CrossEncoder

            start = time.perf_counter()
            logger.info("Loading local reranker model: %s", self.model_name)
            self._model = CrossEncoder(self.model_name)
            elapsed_ms = int((time.perf_counter() - start) * 1000)
            logger.info("Loaded reranker model %s in %d ms", self.model_name, elapsed_ms)
        return self._model

    def rerank(self, query: str, passages: list[str]) -> list[float]:
        if not passages:
            return []
        if not self.enabled:
            return [0.0 for _ in passages]
        model = self._load_model()
        pairs = [(query, text) for text in passages]
        scores = model.predict(pairs)
        return [float(s) for s in scores]


_reranker: Optional[CrossEncoderReranker] = None


def get_reranker() -> CrossEncoderReranker:
    global _reranker
    if _reranker is None:
        _reranker = CrossEncoderReranker()
    return _reranker

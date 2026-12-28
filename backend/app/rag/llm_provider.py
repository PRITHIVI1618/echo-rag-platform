from abc import ABC, abstractmethod
from collections.abc import Generator
from dataclasses import dataclass, field
import logging
import time
from typing import Any, Optional

from app.core.config import get_settings

logger = logging.getLogger(__name__)


@dataclass
class LLMResponse:
    content: str
    model: str
    provider: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    latency_ms: int = 0
    raw_metadata: dict[str, Any] = field(default_factory=dict)


class LLMConfigurationError(RuntimeError):
    """Raised when an LLM provider is missing required configuration (e.g., API key)."""


class LLMProvider(ABC):
    """Provider-agnostic interface so ECHO can swap cloud LLM providers without rewriting RAG."""

    @property
    @abstractmethod
    def provider_name(self) -> str: ...

    @property
    @abstractmethod
    def model_name(self) -> str: ...

    @abstractmethod
    def is_configured(self) -> bool: ...

    @abstractmethod
    def generate(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.2,
        max_tokens: int = 2048,
    ) -> LLMResponse: ...

    @abstractmethod
    def stream(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.2,
        max_tokens: int = 2048,
    ) -> Generator[str, None, None]: ...


class GroqProvider(LLMProvider):
    """Groq Cloud API implementation using the official groq Python SDK."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        model: Optional[str] = None,
        timeout_seconds: Optional[int] = None,
        max_retries: Optional[int] = None,
    ) -> None:
        settings = get_settings()
        self._api_key = (api_key if api_key is not None else settings.groq_api_key).strip()
        self._model = model or settings.groq_model
        self._timeout = timeout_seconds or settings.groq_timeout_seconds
        self._max_retries = max_retries if max_retries is not None else settings.groq_max_retries
        self._client = None

    @property
    def provider_name(self) -> str:
        return "groq"

    @property
    def model_name(self) -> str:
        return self._model

    def is_configured(self) -> bool:
        return bool(self._api_key and not self._api_key.startswith("your-"))

    def _get_client(self):
        if not self.is_configured():
            raise LLMConfigurationError(
                "GROQ_API_KEY is not configured. Add a valid key to your local .env file "
                "(obtain one at https://console.groq.com/keys) and restart the backend."
            )
        if self._client is None:
            from groq import Groq

            self._client = Groq(
                api_key=self._api_key,
                timeout=float(self._timeout),
                max_retries=self._max_retries,
            )
        return self._client

    def generate(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.2,
        max_tokens: int = 2048,
    ) -> LLMResponse:
        client = self._get_client()
        start = time.perf_counter()
        attempt = 0
        last_error: Optional[Exception] = None

        while attempt <= self._max_retries:
            try:
                completion = client.chat.completions.create(
                    model=self._model,
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                )
                latency_ms = int((time.perf_counter() - start) * 1000)
                usage = getattr(completion, "usage", None)
                content = completion.choices[0].message.content or ""
                return LLMResponse(
                    content=content,
                    model=getattr(completion, "model", self._model),
                    provider=self.provider_name,
                    prompt_tokens=getattr(usage, "prompt_tokens", 0) or 0,
                    completion_tokens=getattr(usage, "completion_tokens", 0) or 0,
                    total_tokens=getattr(usage, "total_tokens", 0) or 0,
                    latency_ms=latency_ms,
                )
            except Exception as exc:
                last_error = exc
                err_name = type(exc).__name__
                is_retryable = any(
                    token in err_name.lower() or token in str(exc).lower()
                    for token in ("ratelimit", "timeout", "connection", "503", "502", "500")
                )
                if not is_retryable or attempt >= self._max_retries:
                    logger.error("Groq completion failed (%s): %s", err_name, exc)
                    raise
                sleep_s = min(2 ** attempt, 8)
                logger.warning("Retryable Groq error (%s), backing off %ds", err_name, sleep_s)
                time.sleep(sleep_s)
                attempt += 1

        raise RuntimeError(f"Groq request failed after retries: {last_error}")

    def stream(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.2,
        max_tokens: int = 2048,
    ) -> Generator[str, None, None]:
        client = self._get_client()
        stream_resp = client.chat.completions.create(
            model=self._model,
            messages=messages,
            temperature=temperature,
            max_tokens=max_tokens,
            stream=True,
        )
        for chunk in stream_resp:
            delta = chunk.choices[0].delta if chunk.choices else None
            if delta and delta.content:
                yield delta.content


def get_llm_provider() -> LLMProvider:
    return GroqProvider()

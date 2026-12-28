import os
import shutil
import sys
from pathlib import Path

# Ensure isolated local test DB & Qdrant before importing app
TEST_DIR = Path(__file__).resolve().parent / ".tmp_phase1"
if TEST_DIR.exists():
    shutil.rmtree(TEST_DIR, ignore_errors=True)
TEST_DIR.mkdir(parents=True, exist_ok=True)
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DIR / 'test_echo.db'}"
os.environ["QDRANT_MODE"] = "local"
os.environ["QDRANT_LOCAL_PATH"] = str(TEST_DIR / "qdrant")
os.environ["JWT_SECRET_KEY"] = "test-secret-key-for-phase1-verification-only"

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient

from app.core.database import check_db_health, init_db
from app.core.qdrant import check_qdrant_health, ensure_collection, reset_qdrant_client
from app.main import app
from app.rag.llm_provider import GroqProvider, LLMConfigurationError


def test_health_endpoint():
    init_db()
    with TestClient(app) as client:
        resp = client.get("/api/v1/health")
        assert resp.status_code == 200
        data = resp.json()
        assert data["app"] == "ECHO"
        assert data["database"]["status"] == "ok"
        assert data["qdrant"]["status"] == "ok"
        assert "llm" in data
        assert "embeddings" in data


def test_auth_register_login_me_and_dashboard_metrics():
    init_db()
    with TestClient(app) as client:
        reg = client.post(
            "/api/v1/auth/register",
            json={
                "organization_name": "Acme Institutional Memory",
                "full_name": "Ada Lovelace",
                "email": "ada@example.com",
                "password": "StrongPassword123!",
            },
        )
        assert reg.status_code == 201, reg.text
        token = reg.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        me = client.get("/api/v1/auth/me", headers=headers)
        assert me.status_code == 200
        assert me.json()["email"] == "ada@example.com"
        assert me.json()["organization_name"] == "Acme Institutional Memory"

        login = client.post(
            "/api/v1/auth/login",
            json={"email": "ada@example.com", "password": "StrongPassword123!"},
        )
        assert login.status_code == 200
        assert login.json()["access_token"]

        bad = client.post(
            "/api/v1/auth/login",
            json={"email": "ada@example.com", "password": "WrongPassword!"},
        )
        assert bad.status_code == 401

        metrics = client.get("/api/v1/dashboard/metrics", headers=headers)
        assert metrics.status_code == 200
        m = metrics.json()
        assert m["total_documents"] == 0
        assert m["indexed_documents"] == 0


def test_qdrant_collection_lifecycle():
    reset_qdrant_client()
    result = ensure_collection(vector_size=384, model_name="BAAI/bge-small-en-v1.5")
    assert result["vector_size"] == 384
    health = check_qdrant_health()
    assert health["status"] == "ok"
    assert health["collection_exists"] is True

    # Verify incompatible dimension is rejected
    try:
        ensure_collection(vector_size=768, model_name="incompatible-model")
        raise AssertionError("Expected ValueError for incompatible vector dimension")
    except ValueError as exc:
        assert "Incompatible embedding dimension" in str(exc)


def test_groq_provider_missing_key_guard():
    provider = GroqProvider(api_key="")
    assert provider.is_configured() is False
    try:
        provider.generate([{"role": "user", "content": "ping"}])
        raise AssertionError("Expected LLMConfigurationError when GROQ_API_KEY is empty")
    except LLMConfigurationError as exc:
        assert "GROQ_API_KEY" in str(exc)


def test_db_health():
    init_db()
    status = check_db_health()
    assert status["status"] == "ok"

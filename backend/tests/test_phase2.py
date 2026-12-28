import io
import os
import shutil
import sys
from pathlib import Path
import pytest

TEST_DIR = Path(__file__).resolve().parent / ".tmp_phase2"
if TEST_DIR.exists():
    shutil.rmtree(TEST_DIR, ignore_errors=True)
TEST_DIR.mkdir(parents=True, exist_ok=True)
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DIR / 'test_echo_p2.db'}"
os.environ["QDRANT_MODE"] = "local"
os.environ["QDRANT_LOCAL_PATH"] = str(TEST_DIR / "qdrant")
os.environ["UPLOAD_DIR"] = str(TEST_DIR / "uploads")
os.environ["JWT_SECRET_KEY"] = "test-secret-key-for-phase2-verification-only"

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient

from app.core.database import init_db
from app.core.qdrant import check_qdrant_health, reset_qdrant_client
from app.embeddings import service as emb_module
from app.ingestion.chunker import chunk_document
from app.ingestion.extractors import extract_document
from app.ingestion.validator import FileValidationError, sanitize_filename, validate_upload
from app.main import app


class _DeterministicTestEmbedding:
    """Fast deterministic 384-dim unit-norm embedder for API/DB/Qdrant pipeline tests."""

    model_name = "BAAI/bge-small-en-v1.5"
    is_loaded = True
    dimension = 384

    def embed_texts(self, texts: list[str], use_cache: bool = True) -> list[list[float]]:
        import hashlib
        import math

        out = []
        for t in texts:
            digest = hashlib.sha256(t.encode("utf-8")).digest()
            vec = [float(digest[i % len(digest)]) / 255.0 - 0.5 for i in range(384)]
            norm = math.sqrt(sum(v * v for v in vec)) or 1.0
            out.append([v / norm for v in vec])
        return out

    def embed_query(self, query: str) -> list[float]:
        return self.embed_texts([query])[0]


def test_validator_rules():
    ext, sha = validate_upload("notes.md", b"# Hello\nWorld")
    assert ext == ".md"
    assert len(sha) == 64

    assert sanitize_filename("../../evil file?.pdf") == "evil_file_.pdf"

    with pytest.raises(FileValidationError):
        validate_upload("script.exe", b"MZ...")

    with pytest.raises(FileValidationError):
        validate_upload("empty.txt", b"")

    with pytest.raises(FileValidationError):
        validate_upload("fake.pdf", b"not actually a pdf")


def test_markdown_extraction_and_structure_aware_chunking():
    sample_path = (
        Path(__file__).resolve().parents[2]
        / "data"
        / "sample_documents"
        / "project_atlas_post_mortem.md"
    )
    extracted = extract_document(sample_path, ".md")
    assert extracted.title is not None and "Project Atlas" in extracted.title
    assert extracted.document_date == "2024-03-18"
    assert any(s.is_table for s in extracted.sections)

    chunks = chunk_document(extracted, chunk_size_chars=500, chunk_overlap_chars=80)
    assert len(chunks) >= 3
    assert all(c.source_location for c in chunks)
    assert any(c.section_title == "Incident Timeline" for c in chunks)
    assert any(c.heading_path and "Executive Summary" in c.heading_path for c in chunks)


def test_pdf_and_docx_extraction():
    fitz = pytest.importorskip("fitz")
    docx = pytest.importorskip("docx")

    pdf_path = TEST_DIR / "sample.pdf"
    pdf_doc = fitz.open()
    page = pdf_doc.new_page()
    page.insert_text((72, 72), "Quarterly Incident Review", fontsize=18)
    page.insert_text((72, 110), "2025-05-01 outage lasted 22 minutes due to DNS TTL misconfiguration.")
    pdf_doc.save(str(pdf_path))
    pdf_doc.close()

    extracted_pdf = extract_document(pdf_path, ".pdf")
    assert extracted_pdf.page_count == 1
    assert any("DNS TTL" in s.text for s in extracted_pdf.sections)

    docx_path = TEST_DIR / "sample.docx"
    wdoc = docx.Document()
    wdoc.add_heading("Architecture Policy", level=1)
    wdoc.add_paragraph("All payment services must persist idempotency keys atomically.")
    tbl = wdoc.add_table(rows=2, cols=2)
    tbl.cell(0, 0).text = "Rule"
    tbl.cell(0, 1).text = "Status"
    tbl.cell(1, 0).text = "Idempotency"
    tbl.cell(1, 1).text = "Mandatory"
    wdoc.save(str(docx_path))

    extracted_docx = extract_document(docx_path, ".docx")
    assert extracted_docx.title == "Architecture Policy"
    assert any(s.is_table and "Idempotency" in s.text for s in extracted_docx.sections)


def test_full_upload_index_isolate_reindex_delete_flow(monkeypatch):
    init_db()
    reset_qdrant_client()
    monkeypatch.setattr(emb_module, "_embedding_service", _DeterministicTestEmbedding())

    with TestClient(app) as client:
        # Org A
        reg_a = client.post(
            "/api/v1/auth/register",
            json={
                "organization_name": "Org Alpha",
                "full_name": "Alice",
                "email": "alice@alpha.example.com",
                "password": "StrongPassword123!",
            },
        )
        assert reg_a.status_code == 201
        headers_a = {"Authorization": f"Bearer {reg_a.json()['access_token']}"}

        # Org B (for isolation verification)
        reg_b = client.post(
            "/api/v1/auth/register",
            json={
                "organization_name": "Org Beta",
                "full_name": "Bob",
                "email": "bob@beta.example.com",
                "password": "StrongPassword123!",
            },
        )
        assert reg_b.status_code == 201
        headers_b = {"Authorization": f"Bearer {reg_b.json()['access_token']}"}

        sample_md = (
            Path(__file__).resolve().parents[2]
            / "data"
            / "sample_documents"
            / "project_atlas_post_mortem.md"
        ).read_bytes()

        # Upload
        up = client.post(
            "/api/v1/documents/upload",
            headers=headers_a,
            files={"file": ("project_atlas_post_mortem.md", io.BytesIO(sample_md), "text/markdown")},
            data={"document_type": "post_mortem", "author": "Priya Nair"},
        )
        assert up.status_code == 201, up.text
        doc_data = up.json()
        doc_id = doc_data["id"]
        assert doc_data["status"] == "indexed"
        assert doc_data["chunk_count"] >= 3

        # Duplicate blocked (409)
        dup = client.post(
            "/api/v1/documents/upload",
            headers=headers_a,
            files={"file": ("dup.md", io.BytesIO(sample_md), "text/markdown")},
            data={"document_type": "post_mortem"},
        )
        assert dup.status_code == 409

        # List & chunks
        lst = client.get("/api/v1/documents", headers=headers_a)
        assert lst.status_code == 200
        assert lst.json()["total"] == 1

        chunks_resp = client.get(f"/api/v1/documents/{doc_id}/chunks", headers=headers_a)
        assert chunks_resp.status_code == 200
        assert chunks_resp.json()["total"] == doc_data["chunk_count"]

        # Qdrant has vectors
        qh = check_qdrant_health()
        assert qh["points_count"] == doc_data["chunk_count"]

        # Cross-org isolation: Org B cannot read or delete Org A's document
        assert client.get(f"/api/v1/documents/{doc_id}", headers=headers_b).status_code == 404
        assert client.delete(f"/api/v1/documents/{doc_id}", headers=headers_b).status_code == 404

        # Reindex
        reidx = client.post(f"/api/v1/documents/{doc_id}/reindex", headers=headers_a)
        assert reidx.status_code == 200
        assert reidx.json()["status"] == "indexed"

        # Delete removes doc and vectors
        deleted = client.delete(f"/api/v1/documents/{doc_id}", headers=headers_a)
        assert deleted.status_code == 204
        assert client.get(f"/api/v1/documents/{doc_id}", headers=headers_a).status_code == 404
        qh_after = check_qdrant_health()
        assert qh_after["points_count"] == 0

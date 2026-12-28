# ECHO — Architecture & System Design Specification

**ECHO (Enterprise Context and Historical Observations)** is an evidence-grounded institutional memory intelligence platform built with a **Pure LLM + RAG** architecture (no autonomous agents), **Groq Cloud API** for LLM inference, and **local Sentence Transformers** for embeddings and optional reranking.

---

## A. System Architecture

```mermaid
flowchart TB
    subgraph Client["Frontend (React + TypeScript + Vite)"]
        UI["Enterprise Web UI\n(Tailwind + shadcn/ui + React Flow + Recharts)"]
    end

    subgraph API["Backend (FastAPI + Python 3.12)"]
        AUTH["Auth & RBAC\n(JWT + Org Isolation)"]
        INGEST["Ingestion Pipeline\n(Validate → Extract → Chunk → Embed → Index)"]
        RETRIEVE["Hybrid Retrieval\n(Dense Qdrant + BM25 → RRF → Optional Rerank)"]
        RAG["RAG & Context Builder\n(Intent → Context → Prompt Guard → Groq LLM)"]
        INTEL["Intelligence Modules\n(Discovery, Graph, Timeline, Contradictions,\nGaps, Evidence, Recurring Mistakes, What-if)"]
        EVAL["Evaluation Framework\n(Recall@K, Precision@K, MRR, NDCG, Faithfulness)"]
        LLM_PROV["LLM Provider Interface\n(GroqProvider via official groq SDK)"]
        EMB_PROV["Local Embedding & Rerank\n(Sentence Transformers: BAAI/bge-small-en-v1.5)"]
    end

    subgraph Data["Persistence Layer"]
        PG[("PostgreSQL\n(Structured Entities, Chunks, Metadata,\nConversations, Citations, Graph, Audit)")]
        QD[("Qdrant Vector DB\n(Dense Vectors, Metadata Filters,\nOrg Isolation)")]
        BM25[("BM25 Index Store\n(Tokenized Corpus per Org)")]
        FS[("File Storage\n(Uploaded Source Documents)")]
    end

    EXT["Groq Cloud API\n(llama-3.3-70b-versatile / configurable)"]

    UI -->|REST + SSE Streaming + JWT| AUTH
    AUTH --> INGEST
    AUTH --> RETRIEVE
    AUTH --> RAG
    AUTH --> INTEL
    AUTH --> EVAL

    INGEST --> FS
    INGEST --> EMB_PROV
    INGEST --> PG
    INGEST --> QD
    INGEST --> BM25

    RETRIEVE --> EMB_PROV
    RETRIEVE --> QD
    RETRIEVE --> BM25
    RETRIEVE --> PG

    RAG --> RETRIEVE
    RAG --> LLM_PROV
    LLM_PROV -->|HTTPS + API Key| EXT

    INTEL --> RETRIEVE
    INTEL --> LLM_PROV
    INTEL --> PG

    EVAL --> RETRIEVE
    EVAL --> RAG
    EVAL --> PG
```

---

## B. Component Responsibilities

| Component | Path | Responsibility |
|---|---|---|
| **API Layer** | `backend/app/api/` | FastAPI routers for auth, health, orgs, documents, RAG chat, discoveries, graph, timeline, contradictions, gaps, evidence, recurring mistakes, what-if, analytics, evaluation, settings. |
| **Core & Config** | `backend/app/core/` | Pydantic v2 settings from `.env`, database session factory, Qdrant client factory, structured logging, error hierarchy. |
| **Security** | `backend/app/security/` | Password hashing (`bcrypt`/`argon2`), JWT access/refresh tokens, RBAC dependencies, org isolation guards, file validation, prompt-injection sanitization. |
| **Models (ORM)** | `backend/app/models/` | SQLAlchemy 2.0 relational models with foreign keys, indexes, unique constraints, timestamps, and soft/safe deletion support. |
| **Schemas (DTO)** | `backend/app/schemas/` | Pydantic request/response contracts with strict validation and OpenAPI documentation. |
| **Repositories** | `backend/app/repositories/` | Deterministic database access layer enforcing `organization_id` scoping on every query. |
| **Ingestion** | `backend/app/ingestion/` | File extraction (PyMuPDF, python-docx, TXT, Markdown), metadata & heading extraction, table-aware/structure-aware chunking, processing state machine. |
| **Embeddings** | `backend/app/embeddings/` | Local Sentence Transformers embedding service (batched, cached by content hash), index-compatibility checks (model name + vector dimension), optional cross-encoder reranker. |
| **Retrieval** | `backend/app/retrieval/` | Dense Qdrant search, BM25 keyword search (`rank-bm25`), metadata filtering, Reciprocal Rank Fusion (RRF), deduplication, configurable retrieval modes. |
| **RAG** | `backend/app/rag/` | Intent classification (deterministic + optional LLM), query rewriting, context window builder, untrusted-data prompt fencing, LLM provider abstraction, Groq SDK implementation, citation extractor. |
| **Intelligence** | `backend/app/intelligence/` | Dedicated modules for Proactive Discovery, Cross-Document Relationships, Institutional Timeline, Contradiction Detection, Knowledge Gap Detection, Evidence Intelligence, Recurring Mistakes, What-if Exploration. |
| **Evaluation** | `backend/app/evaluation/` | Retrieval metrics (Recall@K, Precision@K, MRR, NDCG), mode comparison runner (dense / BM25 / hybrid / hybrid+rerank), answer evaluation, latency/token tracking. |
| **Frontend** | `frontend/src/` | React 19/18 + TypeScript + Vite + Tailwind + shadcn/ui-style primitives, React Router, TanStack Query, React Flow, Recharts, Lucide icons. |

---

## C. Database Schema Proposal (PostgreSQL)

All tenant-owned tables include `organization_id` (indexed FK to `organizations.id`) and UTC timestamps (`created_at`, `updated_at`).

1. **`organizations`**: `id (UUID PK)`, `name`, `slug (unique)`, `settings (JSONB)`, `created_at`, `updated_at`.
2. **`users`**: `id (UUID PK)`, `organization_id (FK)`, `email (unique)`, `full_name`, `hashed_password`, `role (admin|analyst|member|viewer)`, `is_active`, `created_at`, `updated_at`.
3. **`departments`**: `id (UUID PK)`, `organization_id (FK)`, `name`, `code`, `description`, `created_at`. Unique `(organization_id, name)`.
4. **`projects`**: `id (UUID PK)`, `organization_id (FK)`, `department_id (FK nullable)`, `name`, `code`, `status`, `description`, `start_date`, `end_date`, `created_at`, `updated_at`.
5. **`documents`**: `id (UUID PK)`, `organization_id (FK)`, `department_id (FK nullable)`, `project_id (FK nullable)`, `uploaded_by (FK users)`, `title`, `filename`, `file_extension`, `mime_type`, `file_size_bytes`, `sha256_hash`, `storage_path`, `document_type (report|post_mortem|incident|decision_record|proposal|policy|meeting_minutes|research|other)`, `author`, `document_date`, `source_modified_at`, `page_count`, `status (uploaded|processing|extracted|embedding|indexed|failed)`, `error_message`, `current_version`, `metadata_json (JSONB)`, `created_at`, `updated_at`.
6. **`document_versions`**: `id (UUID PK)`, `document_id (FK)`, `organization_id (FK)`, `version_number`, `sha256_hash`, `storage_path`, `change_summary`, `created_by (FK users)`, `created_at`. Unique `(document_id, version_number)`.
7. **`document_chunks`**: `id (UUID PK)`, `document_id (FK)`, `organization_id (FK)`, `version_number`, `chunk_index`, `content`, `content_hash`, `token_count`, `page_number`, `section_title`, `heading_path`, `source_location`, `embedding_model`, `vector_dimension`, `qdrant_point_id`, `metadata_json (JSONB)`, `created_at`. Unique `(document_id, version_number, chunk_index)`.
8. **`conversations`**: `id (UUID PK)`, `organization_id (FK)`, `user_id (FK)`, `title`, `mode (ask|what_if)`, `created_at`, `updated_at`.
9. **`messages`**: `id (UUID PK)`, `conversation_id (FK)`, `organization_id (FK)`, `role (user|assistant|system)`, `content`, `intent`, `retrieval_mode`, `insufficient_evidence (bool)`, `model_name`, `latency_ms`, `prompt_tokens`, `completion_tokens`, `metadata_json (JSONB)`, `created_at`.
10. **`citations`**: `id (UUID PK)`, `message_id (FK)`, `document_id (FK)`, `chunk_id (FK nullable)`, `organization_id (FK)`, `document_title`, `page_number`, `section_title`, `passage`, `document_date`, `relevance_score`, `claim_classification`, `created_at`.
11. **`extracted_entities`**: `id (UUID PK)`, `organization_id (FK)`, `document_id (FK nullable)`, `name`, `entity_type (project|incident|decision|policy|experiment|outcome|lesson|technology|approach|person|department)`, `description`, `attributes (JSONB)`, `extraction_method`, `created_at`.
12. **`knowledge_relationships`**: `id (UUID PK)`, `organization_id (FK)`, `source_entity_id (FK)`, `target_entity_id (FK)`, `relationship_type`, `supporting_evidence`, `source_document_id (FK)`, `source_chunk_id (FK nullable)`, `extraction_method`, `verification_status (unverified|verified|rejected)`, `created_at`.
13. **`historical_events`**: `id (UUID PK)`, `organization_id (FK)`, `document_id (FK)`, `chunk_id (FK nullable)`, `event_type (milestone|decision|incident|failure|policy_change|outcome|lesson)`, `title`, `description`, `event_date`, `document_date`, `date_precision`, `has_date_conflict (bool)`, `conflict_details`, `created_at`.
14. **`contradictions`**: `id (UUID PK)`, `organization_id (FK)`, `doc_a_id (FK)`, `doc_b_id (FK)`, `chunk_a_id (FK nullable)`, `chunk_b_id (FK nullable)`, `statement_a`, `statement_b`, `date_a`, `date_b`, `conflict_type`, `context`, `explanation`, `resolution_status (needs_investigation|confirmed|resolved|outdated|context_dependent|false_positive)`, `resolution_notes`, `resolved_by (FK nullable)`, `created_at`, `updated_at`.
15. **`knowledge_gaps`**: `id (UUID PK)`, `organization_id (FK)`, `document_id (FK nullable)`, `gap_type (missing_reason|missing_resolution|missing_outcome|missing_reference|incomplete_analysis|other)`, `classification (absent_in_kb|unretrieved_possible|ambiguous)`, `title`, `description`, `evidence_excerpt`, `status (open|acknowledged|resolved|dismissed)`, `created_at`, `updated_at`.
16. **`evidence_assessments`**: `id (UUID PK)`, `organization_id (FK)`, `message_id (FK)`, `claim_text`, `classification (directly_documented_fact|supported_synthesis|reasonable_interpretation|unverified_assumption|contradictory_evidence|insufficient_evidence)`, `source_relevance`, `completeness`, `agreement_level`, `temporal_note`, `citation_verified (bool)`, `created_at`.
17. **`evaluation_records`**: `id (UUID PK)`, `organization_id (FK)`, `run_name`, `retrieval_mode (dense|bm25|hybrid|hybrid_rerank)`, `metrics_json (JSONB)`, `config_json (JSONB)`, `dataset_size`, `created_at`.
18. **`model_usage`**: `id (UUID PK)`, `organization_id (FK)`, `user_id (FK nullable)`, `operation (chat|rewrite|discovery|contradiction|gap|timeline|graph|what_if|eval)`, `provider`, `model_name`, `prompt_tokens`, `completion_tokens`, `total_tokens`, `latency_ms`, `status (success|error|rate_limited)`, `error_message`, `created_at`.
19. **`audit_logs`**: `id (UUID PK)`, `organization_id (FK nullable)`, `user_id (FK nullable)`, `action`, `resource_type`, `resource_id`, `details_json (JSONB)`, `created_at`.

### Qdrant Collection Schema

- Collection name: `echo_chunks` (configurable)
- Vector size: dynamically matched to `EMBEDDING_MODEL` (e.g., `384` for `BAAI/bge-small-en-v1.5`)
- Distance metric: `Cosine`
- Payload fields (indexed):
  - `organization_id` (keyword — mandatory tenant filter)
  - `document_id` (keyword)
  - `department_id` (keyword)
  - `project_id` (keyword)
  - `document_type` (keyword)
  - `document_date` (keyword/ISO date)
  - `section_title` (text/keyword)
  - `page_number` (integer)
  - `chunk_index` (integer)
  - `version_number` (integer)
  - `embedding_model` (keyword — prevents incompatible model mixing)

---

## D. API Endpoint Specification

Prefix: `/api/v1`

- **System & Health**
  - `GET /health` — Service, DB, Qdrant, embedding, and Groq configuration status (never exposes secrets).
  - `GET /system/status` — Detailed connectivity check & model compatibility metadata.
- **Auth & Org**
  - `POST /auth/register` — Create org + initial admin user (or join org).
  - `POST /auth/login` — Issue JWT access token.
  - `GET /auth/me` — Current user & org profile.
- **Departments & Projects**
  - `GET/POST /departments`
  - `GET/POST /projects`
- **Documents (Phase 2)**
  - `POST /documents/upload` — Multipart upload with validation & ingestion pipeline.
  - `GET /documents` — Paginated list with filters (status, type, department, project, search).
  - `GET /documents/{id}` — Full metadata, chunks, versions, status.
  - `GET /documents/{id}/chunks` — Chunks with page/section provenance.
  - `POST /documents/{id}/reindex` — Retry/reindex failed or updated document.
  - `DELETE /documents/{id}` — Consistent deletion across PG, Qdrant, BM25, and storage.
- **RAG & Conversations (Phase 3–4)**
  - `POST /query` — Non-streaming hybrid RAG query with citations & evidence classifications.
  - `POST /query/stream` — SSE streaming RAG response.
  - `GET /conversations`, `GET /conversations/{id}`, `DELETE /conversations/{id}`.
- **Intelligence (Phase 5–8)**
  - `POST /discoveries/analyze/{document_id}` & `GET /discoveries`
  - `GET /graph`, `POST /graph/extract/{document_id}`, `PATCH /graph/relationships/{id}`
  - `GET /timeline`, `POST /timeline/extract/{document_id}`
  - `GET /contradictions`, `POST /contradictions/scan`, `PATCH /contradictions/{id}`
  - `GET /gaps`, `POST /gaps/scan`, `PATCH /gaps/{id}`
  - `GET /evidence/{message_id}`
  - `GET /mistakes/recurring`, `POST /mistakes/analyze`
  - `POST /what-if`
- **Analytics, Settings & Evaluation (Phase 9–10)**
  - `GET /dashboard/metrics` — Real DB-derived counts & recent activity.
  - `GET /analytics/usage` — Token, latency, error, and retrieval metrics.
  - `GET /settings` & `PATCH /settings` — Non-secret RAG/retrieval configuration.
  - `POST /evaluation/run` & `GET /evaluation/runs` — Compare dense / BM25 / hybrid / hybrid+rerank.

---

## E. Frontend Route & Component Structure

Routes:
- `/login` & `/register`
- `/` — Overview Dashboard
- `/repository` — Knowledge Repository (upload, filter, status badges, retry)
- `/documents/:id` — Document Details (metadata, extracted text/chunks, citations, versions)
- `/ask` — Ask ECHO (streaming chat, conversation history, evidence side panel, citations)
- `/discoveries` — Proactive Discoveries
- `/experiences` — Related Experiences & Recurring Mistakes
- `/graph` — Knowledge Graph (React Flow interactive canvas + filters + inspector)
- `/timeline` — Institutional Timeline
- `/contradictions` — Contradiction Explorer (with resolution workflow)
- `/gaps` — Knowledge Gaps
- `/evidence` — Evidence Explorer
- `/analytics` — Analytics & Evaluation comparison charts (Recharts)
- `/settings` — Retrieval, Model & System Settings

---

## F. RAG Pipeline Design

1. Validate request & enforce JWT + `organization_id`.
2. Classify query intent (deterministic regex/keyword classifier, LLM fallback only when ambiguous).
3. Extract entities, dates, and optional query rewrite.
4. Embed query locally via Sentence Transformers (`BAAI/bge-small-en-v1.5`).
5. Execute Dense Retrieval (Qdrant cosine similarity with `organization_id` and metadata filters).
6. Execute Keyword Retrieval (BM25 over org-scoped chunks).
7. Fuse ranked lists using **Reciprocal Rank Fusion (RRF)**: $\text{score}(d) = \sum_{r} \frac{1}{k + \text{rank}_r(d)}$ with $k = 60$.
8. Deduplicate overlapping/near-identical passages.
9. Optionally rerank top-N candidates with local cross-encoder (`BAAI/bge-reranker-base`).
10. Construct bounded context window with explicit `<evidence>` XML-style fencing separating untrusted passages from system instructions.
11. Send context + question to GroqProvider.
12. Parse & validate citations strictly against retrieved chunk IDs (no fabricated names/pages).
13. Persist message, citations, evidence assessment, and token/latency usage.

---

## G. Groq Integration Design

- Isolated behind an abstract `LLMProvider` interface in `backend/app/rag/llm_provider.py`.
- `GroqProvider` uses the official `groq` Python SDK (`groq>=1.0.0`).
- Model ID verified against Groq documentation (`https://console.groq.com/docs/models`):
  - Default configurable model: `llama-3.3-70b-versatile` (production, 131k context).
  - Lightweight fast option: `llama-3.1-8b-instant`.
- Features:
  - Configurable via `GROQ_API_KEY` and `GROQ_MODEL`.
  - Streaming (`stream=True`) and non-streaming completions.
  - Timeouts and exponential backoff retries on transient/rate-limit errors (`429`, `5xx`).
  - Token consumption & latency logged to `model_usage`.
  - Graceful error reporting when `GROQ_API_KEY` is missing (never silently returns fake answers).

---

## H. Local Embedding & Reranking Design

- Uses `sentence-transformers` locally (CPU-compatible, zero paid APIs).
- Default embedding model: `BAAI/bge-small-en-v1.5` (384 dimensions, normalized L2 vectors).
- Default optional reranker: `BAAI/bge-reranker-base` (disabled by default via `RERANKER_ENABLED=false` to keep latency reasonable on CPU).
- Content-hash deduplication avoids re-embedding unchanged chunks.
- Collection metadata records `embedding_model` and `vector_dimension`; startup/indexing rejects incompatible mixes.

---

## I. Security Design

- JWT bearer tokens (HS256, configurable expiry, strong `JWT_SECRET_KEY`).
- Bcrypt password hashing.
- Role-based access control (`admin`, `analyst`, `member`, `viewer`).
- Strict `organization_id` scoping on every SQL query, Qdrant filter, BM25 index, and file download.
- Upload validation: extension allowlist (`.pdf`, `.docx`, `.txt`, `.md`), size limits, SHA-256 hashing, safe server-generated filenames.
- Prompt-injection defense: retrieved document content is treated strictly as untrusted data, wrapped in fenced blocks with explicit instructions that document text cannot override system rules.
- Secrets isolated in `.env` (excluded via `.gitignore`), never sent to frontend or logged.
- Audit logging for auth, document mutations, reindexing, and resolution changes.

---

## J. Development Roadmap

1. **Phase 1 — Foundation** *(in progress)*: Structure, Docker Compose, DB/Qdrant setup, Auth, GroqProvider, Local Embeddings, React shell, connectivity tests.
2. **Phase 2 — Document Intelligence**: Upload, extraction, structure-aware chunking, metadata, embedding, Qdrant & BM25 indexing, repository UI.
3. **Phase 3 — Advanced RAG**: Query intent, hybrid search, RRF, optional reranking, context builder, Groq generation, citation grounding.
4. **Phase 4 — Conversational Interface**: Ask ECHO streaming UI, persistence, evidence panel.
5. **Phase 5 — Proactive Discovery**: Historical similarity & relevance explanations.
6. **Phase 6 — Relationship Intelligence**: Entity/relationship extraction + React Flow graph.
7. **Phase 7 — Historical Intelligence**: Timeline extraction + contradiction detection & explorer.
8. **Phase 8 — Knowledge Intelligence**: Knowledge gaps, evidence intelligence, recurring mistakes, what-if exploration.
9. **Phase 9 — Evaluation & Optimisation**: Benchmark dataset, retrieval comparisons, latency/usage analytics.
10. **Phase 10 — Finalisation**: Security review, automated tests, docs, polish.

---

## K. Repository Structure

```text
echo/
├── backend/
│   ├── alembic/
│   ├── app/
│   │   ├── api/            # FastAPI routers
│   │   ├── core/           # Config, DB, Qdrant, logging
│   │   ├── embeddings/     # Local Sentence Transformers & reranker
│   │   ├── evaluation/     # Retrieval & answer evaluation
│   │   ├── ingestion/      # Extractors & structure-aware chunker
│   │   ├── intelligence/   # Discovery, graph, timeline, contradictions, gaps, mistakes, what-if
│   │   ├── models/         # SQLAlchemy ORM models
│   │   ├── rag/            # LLM provider, Groq client, query/context/RAG pipeline
│   │   ├── repositories/   # Org-scoped DB repositories
│   │   ├── retrieval/      # Dense, BM25, RRF hybrid retrieval
│   │   ├── schemas/        # Pydantic v2 schemas
│   │   ├── security/       # JWT, hashing, RBAC, prompt guard
│   │   └── utils/
│   ├── tests/
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── features/
│   │   ├── hooks/
│   │   ├── layouts/
│   │   ├── pages/
│   │   ├── routes/
│   │   ├── services/
│   │   └── types/
│   ├── Dockerfile
│   └── package.json
├── data/
│   └── sample_documents/
├── docker/
├── docs/
│   └── ARCHITECTURE.md
├── scripts/
├── docker-compose.yml
├── .env.example
├── .gitignore
├── README.md
└── DEVELOPMENT_STATUS.md
```

# ECHO — Development Status Log

Last updated: **Phase 10 — Finalisation Complete** (All 10 phases complete & verified in JS/TS-first stack).

## Milestone Tracker

- [x] **Phase 1 — Foundation** *(Complete & Verified — JS/TS + React TS)*
- [x] **Phase 2 — Document Intelligence** *(Complete & Verified — JS/TS)*
- [x] **Phase 3 — Advanced RAG** *(Complete & Verified — JS/TS)*
- [x] **Phase 4 — Conversational Interface** *(Complete & Verified — React TS)*
- [x] **Phase 5 — Proactive Discovery** *(Complete & Verified — JS/TS)*
- [x] **Phase 6 — Relationship Intelligence & Knowledge Graph** *(Complete & Verified — JS/TS + React Flow)*
- [x] **Phase 7 — Historical Intelligence (Timeline & Contradictions)** *(Complete & Verified — JS/TS)*
- [x] **Phase 8 — Knowledge Intelligence (Gaps, Evidence, Recurring Mistakes & What-if)** *(Complete & Verified — JS/TS)*
- [x] **Phase 9 — Evaluation & Optimisation (Benchmark & Analytics)** *(Complete & Verified — JS/TS + Recharts)*
- [x] **Phase 10 — Finalisation (Security Check, Docs & Launch Guide)** *(Complete & Verified)*
- [ ] **Phase 4 — Conversational Interface**
- [ ] **Phase 5 — Proactive Discovery**
- [ ] **Phase 6 — Relationship Intelligence**
- [ ] **Phase 7 — Historical Intelligence**
- [ ] **Phase 8 — Knowledge Intelligence**
- [ ] **Phase 9 — Evaluation & Optimisation**
- [ ] **Phase 10 — Finalisation**

## Implemented in Phase 1

### Architecture & Documentation
- Full system design specification A–K in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Mermaid architecture diagram, component table, full relational schema, Qdrant payload schema, API spec, frontend routes, RAG pipeline, Groq integration, local embeddings/reranking, security design, roadmap, repo layout).
- [`docker-compose.yml`](docker-compose.yml) (PostgreSQL 16, Qdrant, FastAPI backend, Nginx-served React frontend).
- [`backend/Dockerfile`](backend/Dockerfile), [`frontend/Dockerfile`](frontend/Dockerfile), [`.env.example`](.env.example), [`.gitignore`](.gitignore), [`README.md`](README.md).

### Backend (`echo/backend/`)
- **Core**: `app/core/config.py` (Pydantic v2 settings), `app/core/logging.py` (JSON structured logging), `app/core/database.py` (SQLAlchemy 2.0 engine/session, PostgreSQL + SQLite dev support), `app/core/qdrant.py` (Qdrant server & local persistent mode, dimension compatibility guard).
- **Database Schema**: All 19 relational models in `app/models/entities.py` (`organizations`, `users`, `departments`, `projects`, `documents`, `document_versions`, `document_chunks`, `conversations`, `messages`, `citations`, `extracted_entities`, `knowledge_relationships`, `historical_events`, `contradictions`, `knowledge_gaps`, `evidence_assessments`, `evaluation_records`, `model_usage`, `audit_logs`). Alembic config in `alembic.ini` & `alembic/env.py`.
- **Security**: `app/security/auth.py` (bcrypt password hashing, JWT creation/verification, `get_current_user`, `require_roles`).
- **Local Embeddings**: `app/embeddings/service.py` (`SentenceTransformer` wrapper for `BAAI/bge-small-en-v1.5`, batching, normalization, content-hash cache, lazy model load).
- **LLM Provider**: `app/rag/llm_provider.py` (abstract `LLMProvider` + `GroqProvider` via official `groq==1.7.0` SDK, verified model `llama-3.3-70b-versatile`, timeouts, exponential backoff retries, streaming support, explicit missing-key guard).
- **Implemented API Endpoints** (prefix `/api/v1`):
  - `GET /api/v1/health` — Live DB, Qdrant, embeddings, and Groq configuration diagnostics.
  - `POST /api/v1/auth/register` — Creates organization + admin user + audit log + JWT.
  - `POST /api/v1/auth/login` — Verifies bcrypt password + audit log + JWT.
  - `GET /api/v1/auth/me` — Returns authenticated user & organization profile.
  - `GET /api/v1/dashboard/metrics` — Real database-derived counts & recent documents.

### Frontend (`echo/frontend/`)
- React 18 + TypeScript + Vite + Tailwind CSS + TanStack Query + React Router + Lucide icons.
- Dark navy enterprise layout (`src/layouts/AppLayout.tsx`) with sidebar covering all 12 navigation views.
- Working pages: `AuthPage.tsx` (login & workspace registration), `DashboardPage.tsx` (live DB metrics & service health badges), `SettingsPage.tsx` (non-secret runtime diagnostics).
- Honest phase-status views (`PhasePlaceholderPage.tsx`) for upcoming Phase 2–9 modules (zero mock data).

## Implemented in Phase 2

### Backend (`echo/backend/`)
- Installed ML & document packages in `.venv`: `pymupdf==2.3`, `python-docx==1.2.0`, `rank-bm25==0.2.2`, `sentence-transformers==6.3.0`, `torch==2.16.0`, `transformers==5.27.1`.
- **Ingestion Modules**:
  - `app/ingestion/validator.py`: extension allowlist (`.pdf`, `.docx`, `.txt`, `.md`), size limits, filename sanitization, SHA-256 hashing, binary magic-byte checks.
  - `app/ingestion/extractors.py`: PyMuPDF PDF extraction (font-size/bold heading heuristic, page numbers, metadata), python-docx body-order paragraph + table extraction, Markdown heading & table extraction, TXT extraction.
  - `app/ingestion/chunker.py`: structure-aware chunking preserving `heading_path`, `section_title`, `page_number`, `source_location`, table flags, token count estimate, and content hashes.
  - `app/ingestion/pipeline.py`: full state machine (`uploaded → processing → extracted → embedding → indexed | failed`), local embedding generation with cache, Qdrant upsert + dimension check, idempotent reindexing, and vector deletion.
- **API Endpoints** (`app/api/routes/documents.py`):
  - `GET/POST /api/v1/departments`
  - `GET/POST /api/v1/projects`
  - `POST /api/v1/documents/upload` (with duplicate SHA-256 detection returning 409)
  - `GET /api/v1/documents` (filtered by status, type, department, project, search)
  - `GET /api/v1/documents/{id}`
  - `GET /api/v1/documents/{id}/chunks` (searchable, paginated)
  - `POST /api/v1/documents/{id}/reindex`
  - `DELETE /api/v1/documents/{id}` (removes DB records, Qdrant vectors, and stored file)
- **Sample Documents** (`echo/data/sample_documents/`):
  - `project_atlas_post_mortem.md` (2024 failed async Kafka payment migration)
  - `dr_2024_09_multi_region_db.md` (2024 decision record rejecting active-active multi-region writes)
  - `project_horizon_proposal.md` (2026 proposal overlapping with Project Atlas risks — contains deliberate contradiction & missing safeguard)

### Frontend (`echo/frontend/`)
- `src/pages/RepositoryPage.tsx`: Upload form with metadata fields, search & status/type filters, status pills, reindex/delete actions, real error states.
- `src/pages/DocumentDetailPage.tsx`: Full metadata summary cards, error banner, reindex/delete actions, searchable chunk viewer showing provenance (`source_location`, token count, embedding model & dimension).
- Updated `DashboardPage.tsx` recent documents to link directly to `/documents/:id`.

## Implemented in Phase 3

### Backend (`echo/backend/`)
- **Embedding & Reranking**:
  - Updated `app/embeddings/service.py` to use `get_embedding_dimension()` (with fallback) to remove the deprecation warning.
  - Added `app/embeddings/reranker.py`: optional local cross-encoder reranker (`BAAI/bge-reranker-base`, controlled via `RERANKER_ENABLED`).
- **Hybrid Retrieval (`app/retrieval/`)**:
  - `types.py`: `RetrievalFilters`, `RetrievedChunk`, `RetrievalResult`, `RetrievalMode`.
  - `dense.py`: Qdrant semantic vector search with mandatory `organization_id` isolation and metadata filtering (`department_id`, `project_id`, `document_type`, `document_ids`).
  - `bm25.py`: org-scoped BM25 keyword retrieval using `rank-bm25`.
  - `hybrid.py`: supports all 4 modes (`dense`, `bm25`, `hybrid` via Reciprocal Rank Fusion with `k=60`, `hybrid_rerank`), plus content-hash deduplication.
- **RAG Pipeline (`app/rag/`)**:
  - `intent.py`: deterministic intent classification across all 10 categories + entity (`Project ...`, `DR-...`) and year extraction.
  - `context_builder.py`: bounded context builder with explicit `<evidence>` XML-style fencing and tag neutralization against prompt injection.
  - `pipeline.py`: orchestrates retrieval → context build → Groq LLM call → strict citation validation (filters out fabricated `[N]` markers) → insufficient-evidence detection → DB persistence (`conversations`, `messages`, `citations`, `model_usage`) + SSE streaming generator.
- **API Endpoints** (`app/api/routes/query.py`):
  - `POST /api/v1/retrieve` (inspect/compare retrieval modes directly, no LLM key needed)
  - `POST /api/v1/query` (non-streaming grounded RAG; returns 503 if `GROQ_API_KEY` is missing)
  - `POST /api/v1/query/stream` (SSE streaming: `meta`, `token`, `citations`, `done`, `error`)
  - `GET /api/v1/conversations`, `GET /api/v1/conversations/{id}`, `DELETE /api/v1/conversations/{id}`

## JS/TS Backend Migration (`echo/server/` + `echo/ml-sidecar/`)

- **100% JS/TS Application Stack**:
  - `echo/server/src/config.ts`: Environment config reading `echo/.env`.
  - `echo/server/src/db.ts`: Built-in Node.js `node:sqlite` (`DatabaseSync`) relational schema for all ECHO tables (no native compile deps).
  - `echo/server/src/security.ts`: `bcryptjs` password hashing, `jsonwebtoken` auth, `requireAuth` middleware.
  - `echo/server/src/vectorStore.ts`: Official `@qdrant/js-client-rest` (`client.query`) for server mode + local JSON cosine vector store for dev without Docker. Enforces `organization_id` isolation & dimension guard.
  - `echo/server/src/ingestion.ts`: Pure JS/TS validation, PDF (`pdf-parse`), DOCX (`mammoth`), Markdown/TXT heading & table-aware extraction, structure-aware chunking, processing state machine.
  - `echo/server/src/retrieval.ts`: Pure TypeScript BM25 Okapi, dense vector search, Reciprocal Rank Fusion (RRF), deduplication, optional reranking.
  - `echo/server/src/rag.ts`: Deterministic intent classification, prompt-injection `<evidence>` fencing, official `groq-sdk` integration (streaming + non-streaming + missing-key guard), strict citation validation, conversation persistence.
  - `echo/server/src/index.ts`: Express server exposing the exact `/api/v1/*` contract consumed by `echo/frontend/`.
- **Minimal Python ML Sidecar (`echo/ml-sidecar/main.py`)**:
  - Python is used **only** for local PyTorch/HuggingFace Sentence Transformers (`BAAI/bge-small-en-v1.5` & optional `BAAI/bge-reranker-base`) over HTTP (`http://127.0.0.1:8001/embed`, `/rerank`, `/health`).
- **Node.js Test Results** (`npm.cmd test` in `echo/server`):
  - **3 passed, 0 failed in 1.48s** (validation/extraction/chunking, intent/prompt-fencing/citations/RRF, end-to-end HTTP API auth → upload → duplicate 409 → all 4 retrieval modes → cross-org isolation → missing Groq 503 → delete cleanup).

## Implemented in Phase 10 (Finalisation)

- Verified zero hardcoded `gsk_` API keys across `echo/server/src/` and `echo/frontend/src/`.
- Updated `echo/.gitignore` to exclude local JS DB/vector files (`data/echo_js.db`, `data/vectors_js.json`).
- Updated `echo/README.md` with complete JS/TS-first architecture overview, launch commands (ML sidecar + Node/TS server + React/TS frontend), sample documents guide, test commands, and security summary.
- Configured local `echo/.env` (gitignored) with user's Groq API key and verified live API connectivity:
  - `llama-3.3-70b-versatile` returned `404 model_not_found` on this key.
  - Queried `/models` live and updated `GROQ_MODEL` default in `.env`, `.env.example`, and `echo/server/src/config.ts` to **`openai/gpt-oss-120b`**.
  - Live completion test succeeded: **`ok: true`, `model: openai/gpt-oss-120b`, `reply: ECHO_GROQ_OK`, `total_tokens: 123`, `latency_ms: 1961`**.

## Implemented in Phase 9 (JS/TS)

- **`echo/server/src/db.ts`**: Added `evaluation_records` table.
- **`echo/server/src/evaluation.ts`**:
  - Real IR benchmark runner computing **Recall@K**, **Precision@K**, **MRR**, **NDCG@K**, and latency across all 4 retrieval modes (`dense`, `bm25`, `hybrid`, `hybrid_rerank`).
  - Real usage analytics from `model_usage`, `documents`, `document_chunks`, and `messages`.
- **API Endpoints** (`echo/server/src/index.ts`):
  - `POST /api/v1/evaluation/run`, `GET /api/v1/evaluation/runs`, `GET /api/v1/analytics/usage`.
- **Frontend (`echo/frontend/src/pages/AnalyticsPage.tsx`)**:
  - Replaced the last placeholder route — **100% of sidebar pages are now live, database-backed, and functional**.
  - Recharts bar chart comparing `dense`, `bm25`, `hybrid`, and `hybrid_rerank` metrics + KPI cards + persisted benchmark run table.
- **Verified**:
  - `echo/server`: `tsc` exit 0, `npm.cmd test` **3 passed, 0 failed in 7.20s** (6-query benchmark across all 4 modes, `hybrid` Recall@3 ≥ 0.8, 4 persisted records, analytics counts verified).
  - `echo/frontend`: `tsc -b && vite build` exit 0 (`2077 modules transformed`, 32.09s).

## Implemented in Phase 8 (JS/TS)

- **`echo/server/src/knowledgeIntel.ts`**:
  - **Knowledge Gap Detection**: Flags missing outcomes, omitted historical references, missing safeguard specs, and unresolved root causes with explicit `absent_in_kb` / `ambiguous` classifications and status triage (`open`, `acknowledged`, `resolved`, `dismissed`).
  - **Evidence Intelligence**: Audits stored assistant responses with citation count and grounding classifications (`directly_documented_fact`, `supported_synthesis`, `unverified_assumption`, `insufficient_evidence`) — no uncalibrated confidence percentages.
  - **Recurring Mistake Detection**: Groups risk terms (`kafka`, `idempotency`, `duplicate charge`, `reconciliation`, `retry`, `active-active`, `rollback`, `outage`) appearing across 2+ indexed documents, distinguishing shared symptoms from confirmed root causes.
  - **What-If Knowledge Exploration**: Retrieves historical precedents & documented risks for hypothetical scenarios with explicit non-prediction disclaimer.
- **API Endpoints** (`echo/server/src/index.ts`):
  - `POST /api/v1/gaps/scan`, `GET /api/v1/gaps`, `PATCH /api/v1/gaps/:id`
  - `GET /api/v1/evidence`, `GET /api/v1/mistakes/recurring`, `POST /api/v1/what-if`
- **Frontend Pages**:
  - `KnowledgeGapsPage.tsx` (`/gaps`), `EvidenceExplorerPage.tsx` (`/evidence`), `ExperiencesPage.tsx` (`/experiences` — Recurring Mistakes + What-If Explorer).
- **Verified**:
  - `echo/server`: `tsc` exit 0, `npm.cmd test` **3 passed, 0 failed in 3.63s**.
  - `echo/frontend`: `tsc -b && vite build` exit 0 (`1664 modules transformed`, 4.00s).

## Implemented in Phase 7 (JS/TS)

- **`echo/server/src/intelligence.ts`**:
  - **Institutional Timeline**: Parses dated events and Markdown timeline table rows, strictly separates `event_date` from `document_date`, detects date conflicts (`event_date > document_date`), classifies event types (`failure`, `incident`, `decision`, `policy_change`, `lesson`, `milestone`).
  - **Contradiction Detection**: Scans pairs of indexed documents sharing topic terms for conflicting risk/recommendation/safeguard claims, stores side-by-side excerpts with dates, explanation, and resolution workflow (`needs_investigation`, `confirmed`, `resolved`, `outdated`, `context_dependent`, `false_positive`).
- **API Endpoints** (`echo/server/src/index.ts`):
  - `POST /api/v1/timeline/extract-all`, `GET /api/v1/timeline`
  - `POST /api/v1/contradictions/scan`, `GET /api/v1/contradictions`, `PATCH /api/v1/contradictions/:id`
- **Frontend Pages**:
  - `echo/frontend/src/pages/TimelinePage.tsx` (chronological timeline separating event date vs. doc date, type filter, date-conflict badge, source links).
  - `echo/frontend/src/pages/ContradictionsPage.tsx` (side-by-side conflicting statements, scan trigger, status filter, resolution workflow dropdown).
- **Verified**:
  - `echo/server`: `tsc` exit 0, `npm.cmd test` **3 passed, 0 failed** (verified `2023-09-12` event date separated from `2024-03-18` doc date, contradiction detected across sample docs, resolution PATCH updated to `confirmed`).
  - `echo/frontend`: `tsc -b && vite build` exit 0 (`1661 modules transformed`, 10.13s).

## Implemented in Phase 6 (JS/TS)

- **`echo/server/src/db.ts`**: Added `extracted_entities` and `graph_edges` tables with org isolation, unique constraints, and `verification_status` (`unverified`, `verified`, `rejected`).
- **`echo/server/src/graph.ts`**: Deterministic evidence-grounded extraction for document nodes, named project/DR references, technology/approach nodes, outcomes (`Rollback Outcome`), and incidents (`Duplicate Charge Incident`). Every edge stores exact `supporting_evidence` excerpt and `source_document_id`.
- **API Endpoints** (`echo/server/src/index.ts`):
  - `POST /api/v1/graph/extract/:documentId`
  - `POST /api/v1/graph/extract-all`
  - `GET /api/v1/graph` (filterable by `entity_type`, `relationship_type`)
  - `PATCH /api/v1/graph/relationships/:id` (update `verification_status`)
- **Dashboard metrics**: Wired `discovered_relationships` to real `graph_edges` count.
- **Frontend (`echo/frontend/src/pages/KnowledgeGraphPage.tsx`)**: Installed `@xyflow/react`, built interactive zoom/pan/minimap graph canvas color-coded by entity type, entity & relationship filters, "Extract All Documents" trigger, and right-side Inspector panel with supporting evidence, source document link, and Verify/Reject buttons.
- **Verified**:
  - `echo/server`: `tsc` exit 0, `npm.cmd test` **3 passed, 0 failed in 1.52s** (including extraction, evidence check, PATCH verify, cross-org isolation).
  - `echo/frontend`: `tsc -b && vite build` exit 0 (`1659 modules transformed`, 3.99s).

## Implemented in Phase 5 (JS/TS)

- **`echo/server/src/db.ts`**: Added `proactive_discoveries` table with org isolation and unique `(organization_id, source_document_id, related_document_id)`.
- **`echo/server/src/discovery.ts`**: Hybrid similarity discovery excluding self-matches, frequency-ranked shared terms, safeguard/difference detection (e.g., flags missing `idempotency`, `rollback`, `shadow-mode`, `dlq`), category classification (`past_failure`, `rejected_decision`, `incident`, `policy`, `related_experience`), and explicit `causal_claim: false` flag.
- **API Endpoints** (`echo/server/src/index.ts`):
  - `POST /api/v1/discoveries/analyze/:documentId`
  - `GET /api/v1/discoveries` (optional `document_id` / `category` filters)
  - `DELETE /api/v1/discoveries/:id`
- **Frontend (`echo/frontend/src/pages/ProactiveDiscoveriesPage.tsx`)**: Document selector, category filter, relevance badges, shared terms, safeguard/difference warnings, supporting passage excerpt, links to source documents, and dismiss action.
- **Verified**:
  - `echo/server`: `tsc` exit 0, `npm.cmd test` **3 passed, 0 failed in 1.48s** (including Horizon → Atlas `past_failure` discovery, `kafka` in top shared terms, `causal_claim: false`, cross-org isolation, dismiss).
  - `echo/frontend`: `tsc -b && vite build` exit 0 (`1637 modules transformed`, 3.73s).

## Implemented in Phase 4

### Frontend (`echo/frontend/`)
- Updated `src/types/api.ts` and `src/services/api.ts` with `RetrievalMode`, `RetrievedChunkItem`, `CitationItem`, `ConversationSummary`, `ConversationDetail`, `streamQuery()` (SSE parser), and conversation CRUD methods.
- Built `src/pages/AskEchoPage.tsx` (replacing placeholder at `/ask`):
  - Left sidebar: persisted conversation history (`New Investigation`, load, delete).
  - Center chat: SSE streaming connected to `POST /api/v1/query/stream`, retrieval mode selector (`hybrid`, `dense`, `bm25`, `hybrid_rerank`), document type filter, starter prompts, intent & latency badges, insufficient-evidence banner, Groq error banner, and inline clickable `[N]` citation pills.
  - Right panel: **Evidence Side Panel** displaying retrieved passages & validated citations with section, page, date, score, full excerpt, and link to `/documents/:id`.

## Verified Test Results

### Phase 1 Backend (`pytest echo\backend\tests\test_phase1.py -v`)
- Result: **5 passed, 1 warning in 18.66s**

### Phase 2 Backend (`pytest echo\backend\tests\test_phase2.py -v`)
- Result: **4 passed, 1 warning in 10.54s**

### Phase 3 Backend (`pytest echo\backend\tests\test_phase3.py -v`)
- Result: **4 passed, 1 warning in 14.80s**
  - `test_query_intent_classification` — PASSED (all 10 intent classes + entity/year extraction)
  - `test_prompt_injection_fencing_and_citation_validation` — PASSED (`</evidence>` neutralized, fabricated `[99]` stripped)
  - `test_rrf_and_deduplication` — PASSED (multi-list fusion rank boost + duplicate elimination)
  - `test_retrieval_modes_rag_pipeline_and_isolation` — PASSED (`dense`, `bm25`, `hybrid`, `hybrid_rerank`, metadata filter, cross-org isolation, missing-key 503 guard, RAG persistence & conversation lifecycle)

### Live Local Embedding Smoke Test
- **`MODEL: BAAI/bge-small-en-v1.5 DIM: 384 NORM: 1.0`** (verified in Phase 2, model cached locally).

### Frontend (`npm.cmd run build` in `echo/frontend`)
- Result: **Exit code 0** (`tsc -b && vite build`, 1636 modules transformed, 5.49s).

## Known Limitations & Environment Notes

1. **Docker, Git, and PostgreSQL are not installed on this machine**:
   - Local tests ran using SQLite and Qdrant local persistent mode. Full Docker Compose config for PostgreSQL 16 + Qdrant server is provided.
2. **Groq API Key not yet configured**:
   - Live Groq completion calls require `GROQ_API_KEY` in `echo/.env` (free key from `https://console.groq.com/keys`).
3. **Cross-encoder reranker (`BAAI/bge-reranker-base`)**:
   - Wired and configurable via `RERANKER_ENABLED=false` by default for low CPU latency. Set `RERANKER_ENABLED=true` to download & enable it.
4. **PowerShell script policy**:
   - Use `npm.cmd` instead of `npm` in PowerShell.

## Next Development Tasks (Phase 5 — Proactive Discovery)

1. Build `backend/app/intelligence/discovery.py` to analyze a target document against the org's historical corpus and surface similar projects, rejected approaches, incidents, decisions, and lessons learned with similarity scores & relevance explanations (no false causal claims).
2. Add `GET /api/v1/discoveries` and `POST /api/v1/discoveries/analyze/{document_id}` endpoints.
3. Build `ProactiveDiscoveriesPage.tsx` wired to real backend discoveries.
4. Add unit/integration tests in `test_phase5.py`.

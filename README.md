# ECHO — Enterprise Context and Historical Observations

ECHO is an evidence-grounded institutional memory intelligence platform designed to help organisations retrieve forgotten knowledge, discover cross-document relationships, reconstruct historical timelines, detect contradictions, identify knowledge gaps, avoid repeating mistakes, and benchmark retrieval quality.

## Architecture (JS/TS-First)

- **Frontend (`echo/frontend/`)**: React + TypeScript + Vite + Tailwind CSS + TanStack Query + React Router + React Flow (`@xyflow/react`) + Recharts + Lucide React (**100% TypeScript**).
- **Backend API (`echo/server/`)**: Node.js + TypeScript + Express + `groq-sdk` + `@qdrant/js-client-rest` + built-in `node:sqlite` + `bcryptjs` + `jsonwebtoken` + `multer` + `pdf-parse` + `mammoth` (**100% TypeScript**).
  - Pure TS BM25 Okapi keyword search, dense vector search, Reciprocal Rank Fusion (RRF), deduplication, prompt-injection `<evidence>` fencing, strict citation validation, and SSE streaming.
- **Minimal Python ML Sidecar (`echo/ml-sidecar/`)**: Used **only** for local PyTorch/HuggingFace Sentence Transformers embeddings (`BAAI/bge-small-en-v1.5`, 384-dim) and optional cross-encoder reranking (`BAAI/bge-reranker-base`). Zero paid embedding APIs.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full design specification and [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) for verified milestone results.

## Local Setup & Run Guide

### 1. Configure Environment

Copy `.env.example` to `.env` and add your free Groq API key locally (never commit `.env`):

```powershell
Copy-Item .env.example .env
# Edit echo/.env and set:
# GROQ_API_KEY=gsk_...
# GROQ_MODEL=llama-3.3-70b-versatile
# QDRANT_MODE=local
```

### 2. Start the Minimal Python ML Sidecar *(for local dense embeddings)*

```powershell
cd echo
backend\.venv\Scripts\python.exe -m uvicorn ml-sidecar.main:app --host 127.0.0.1 --port 8001
```

### 3. Start the Node.js / TypeScript Backend API

```powershell
cd echo\server
npm.cmd install
npm.cmd run build
npm.cmd start
```

- API Health: `http://localhost:8000/api/v1/health`

### 4. Start the React / TypeScript Frontend

```powershell
cd echo\frontend
npm.cmd install
npm.cmd run dev
```

- App URL: `http://localhost:5173`

*(Note: On Windows hosts where `npm.ps1` is blocked by execution policy, use `npm.cmd`.)*

## Implemented Pages (All 12 Live & Database-Backed)

1. **Overview Dashboard** (`/`) — Real DB metrics & infrastructure status
2. **Knowledge Repository** (`/repository`) — Upload PDF/DOCX/TXT/MD, validate, chunk, index, filter, retry, delete
3. **Document Details** (`/documents/:id`) — Metadata, processing status, searchable chunk provenance
4. **Ask ECHO** (`/ask`) — SSE streaming RAG chat, conversation history, retrieval mode selector, inline citations, Evidence Side Panel
5. **Proactive Discoveries** (`/discoveries`) — Historical similarity, shared terms, missing safeguard hints (`causal_claim: false`)
6. **Related Experiences & What-If** (`/experiences`) — Recurring risk patterns & hypothetical precedent explorer
7. **Knowledge Graph** (`/graph`) — Interactive React Flow canvas with evidence inspector & Verify/Reject workflow
8. **Institutional Timeline** (`/timeline`) — Event date vs. document date reconstruction with conflict badges
9. **Contradiction Explorer** (`/contradictions`) — Side-by-side conflicting statements with triage workflow
10. **Knowledge Gaps** (`/gaps`) — Missing outcomes, references, and safeguards with status tracking
11. **Evidence Explorer** (`/evidence`) — Grounding audit without uncalibrated confidence percentages
12. **Analytics & Evaluation** (`/analytics`) — Recharts comparison of Dense / BM25 / Hybrid / Hybrid+Rerank (`Recall@K`, `Precision@K`, `MRR`, `NDCG@K`) & LLM usage

## Sample Documents

Three realistic institutional memory records are included in `data/sample_documents/` for immediate testing:
- `project_atlas_post_mortem.md`
- `dr_2024_09_multi_region_db.md`
- `project_horizon_proposal.md`

## Running Tests

```powershell
cd echo\server
npm.cmd run build
npm.cmd test
```

## Security Controls

- `GROQ_API_KEY` stays strictly server-side in `.env` (never exposed to frontend or logged).
- Every SQL query, vector search, and mutation is scoped by `organization_id`.
- Retrieved document passages are wrapped in `<evidence>` fences with tag neutralization to resist prompt injection.
- Citations are validated strictly against retrieved chunk IDs (no fabricated document names or pages).
- Passwords hashed with `bcryptjs`; sessions authenticated via signed JWT bearer tokens.

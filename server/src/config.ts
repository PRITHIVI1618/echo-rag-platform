import dotenv from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..')

dotenv.config({ path: path.join(PROJECT_ROOT, '.env') })
dotenv.config()

export const config = {
  appName: process.env.APP_NAME ?? 'ECHO',
  appEnv: process.env.APP_ENV ?? 'development',
  port: Number(process.env.PORT ?? process.env.API_PORT ?? 8000),
  apiPrefix: process.env.API_PREFIX ?? '/api/v1',
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  // Cloud LLM (Groq)
  groqApiKey: (process.env.GROQ_API_KEY ?? '').trim(),
  groqModel: process.env.GROQ_MODEL ?? 'openai/gpt-oss-120b',
  groqTimeoutMs: Number(process.env.GROQ_TIMEOUT_SECONDS ?? 60) * 1000,
  groqMaxRetries: Number(process.env.GROQ_MAX_RETRIES ?? 3),

  // Storage & DB
  sqlitePath: process.env.SQLITE_PATH ?? path.join(PROJECT_ROOT, 'data', 'echo_js.db'),
  uploadDir: process.env.UPLOAD_DIR ?? path.join(PROJECT_ROOT, 'data', 'uploads'),
  maxUploadSizeMb: Number(process.env.MAX_UPLOAD_SIZE_MB ?? 25),

  // Vector DB
  qdrantMode: (process.env.QDRANT_MODE ?? 'local').toLowerCase(),
  qdrantUrl: process.env.QDRANT_URL ?? 'http://localhost:6333',
  qdrantApiKey: process.env.QDRANT_API_KEY ?? '',
  qdrantCollection: process.env.QDRANT_COLLECTION ?? 'echo_chunks',
  localVectorPath: process.env.LOCAL_VECTOR_PATH ?? path.join(PROJECT_ROOT, 'data', 'vectors_js.json'),

  // Minimal Python ML sidecar (ONLY used for local Sentence Transformers weights)
  mlSidecarUrl: (process.env.ML_SIDECAR_URL ?? 'http://127.0.0.1:8001').replace(/\/$/, ''),
  embeddingModel: process.env.EMBEDDING_MODEL ?? 'BAAI/bge-small-en-v1.5',
  rerankerModel: process.env.RERANKER_MODEL ?? 'BAAI/bge-reranker-base',
  rerankerEnabled: (process.env.RERANKER_ENABLED ?? 'false').toLowerCase() === 'true',

  // Auth
  jwtSecret: process.env.JWT_SECRET_KEY ?? 'dev-only-insecure-secret-change-me-in-production',
  jwtExpireMinutes: Number(process.env.JWT_ACCESS_TOKEN_EXPIRE_MINUTES ?? 120),

  // Chunking & retrieval
  chunkSize: Number(process.env.CHUNK_SIZE ?? 750),
  chunkOverlap: Number(process.env.CHUNK_OVERLAP ?? 120),
  rrfK: Number(process.env.RRF_K ?? 60),

  get groqConfigured(): boolean {
    return Boolean(this.groqApiKey && !this.groqApiKey.startsWith('your-'))
  },
}

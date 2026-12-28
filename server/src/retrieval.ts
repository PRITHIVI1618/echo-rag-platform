import crypto from 'node:crypto'
import { config } from './config.js'
import { getDb } from './db.js'
import { getEmbeddingProvider } from './embeddingClient.js'
import { searchVectors } from './vectorStore.js'

export type RetrievalMode = 'dense' | 'bm25' | 'hybrid' | 'hybrid_rerank'

export interface RetrievedChunk {
  chunk_id: string
  document_id: string
  document_title: string
  content: string
  page_number: number | null
  section_title: string | null
  heading_path: string | null
  source_location: string | null
  document_date: string | null
  document_type: string | null
  dense_score: number | null
  bm25_score: number | null
  rrf_score: number | null
  rerank_score: number | null
  final_score: number
}

export interface RetrievalFilters {
  organization_id: string
  document_type?: string
  department_id?: string
  project_id?: string
}

export interface RetrievalResult {
  query: string
  mode: RetrievalMode
  latency_ms: number
  embedding_latency_ms: number
  rerank_applied: boolean
  candidates_considered: number
  items: RetrievedChunk[]
}

function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9_]+/g) ?? []).filter(Boolean)
}

export function bm25Search(query: string, filters: RetrievalFilters, topK = 24): RetrievedChunk[] {
  const db = getDb()
  const where: string[] = [
    'c.organization_id = ?',
    'd.organization_id = ?',
    "d.status = 'indexed'",
  ]
  const params: Array<string> = [filters.organization_id, filters.organization_id]
  if (filters.document_type) {
    where.push('d.document_type = ?')
    params.push(filters.document_type)
  }
  if (filters.department_id) {
    where.push('d.department_id = ?')
    params.push(filters.department_id)
  }
  if (filters.project_id) {
    where.push('d.project_id = ?')
    params.push(filters.project_id)
  }

  const rows = db
    .prepare(
      `SELECT c.id AS chunk_id, c.document_id, d.title AS document_title, c.content,
              c.page_number, c.section_title, c.heading_path, c.source_location,
              d.document_date, d.document_type
       FROM document_chunks c
       JOIN documents d ON c.document_id = d.id
       WHERE ${where.join(' AND ')}`
    )
    .all(...params) as Array<Record<string, unknown>>

  if (!rows.length) return []
  const queryTokens = tokenize(query)
  if (!queryTokens.length) return []

  const docTokens = rows.map((r) =>
    tokenize(`${String(r.document_title)} ${String(r.section_title ?? '')} ${String(r.content)}`)
  )
  const N = docTokens.length
  const avgdl = docTokens.reduce((sum, t) => sum + t.length, 0) / N || 1
  const k1 = 1.5
  const b = 0.75

  // Document frequency for query terms
  const df = new Map<string, number>()
  for (const qt of new Set(queryTokens)) {
    let count = 0
    for (const dt of docTokens) {
      if (dt.includes(qt)) count++
    }
    df.set(qt, count)
  }

  const scored: Array<{ score: number; row: Record<string, unknown> }> = []
  for (let i = 0; i < N; i++) {
    const dt = docTokens[i]
    const dl = dt.length
    const tf = new Map<string, number>()
    for (const tok of dt) tf.set(tok, (tf.get(tok) ?? 0) + 1)

    let score = 0
    for (const qt of queryTokens) {
      const f = tf.get(qt) ?? 0
      if (f === 0) continue
      const n = df.get(qt) ?? 0
      const idf = Math.log((N - n + 0.5) / (n + 0.5) + 1)
      score += (idf * (f * (k1 + 1))) / (f + k1 * (1 - b + (b * dl) / avgdl))
    }
    if (score > 0) scored.push({ score, row: rows[i] })
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map(({ score, row }) => ({
      chunk_id: String(row.chunk_id),
      document_id: String(row.document_id),
      document_title: String(row.document_title),
      content: String(row.content),
      page_number: (row.page_number as number | null) ?? null,
      section_title: (row.section_title as string | null) ?? null,
      heading_path: (row.heading_path as string | null) ?? null,
      source_location: (row.source_location as string | null) ?? null,
      document_date: (row.document_date as string | null) ?? null,
      document_type: (row.document_type as string | null) ?? null,
      dense_score: null,
      bm25_score: Number(score.toFixed(4)),
      rrf_score: null,
      rerank_score: null,
      final_score: Number(score.toFixed(4)),
    }))
}

export function reciprocalRankFusion(lists: RetrievedChunk[][], rrfK = config.rrfK): RetrievedChunk[] {
  const merged = new Map<string, RetrievedChunk>()
  const scores = new Map<string, number>()

  for (const list of lists) {
    list.forEach((item, idx) => {
      const rank = idx + 1
      scores.set(item.chunk_id, (scores.get(item.chunk_id) ?? 0) + 1 / (rrfK + rank))
      const existing = merged.get(item.chunk_id)
      if (!existing) {
        merged.set(item.chunk_id, { ...item })
      } else {
        if (existing.dense_score === null && item.dense_score !== null) existing.dense_score = item.dense_score
        if (existing.bm25_score === null && item.bm25_score !== null) existing.bm25_score = item.bm25_score
      }
    })
  }

  return Array.from(merged.values())
    .map((c) => {
      const rrf = Number((scores.get(c.chunk_id) ?? 0).toFixed(5))
      return { ...c, rrf_score: rrf, final_score: rrf }
    })
    .sort((a, b) => b.final_score - a.final_score)
}

export function deduplicateChunks(chunks: RetrievedChunk[]): RetrievedChunk[] {
  const seen = new Set<string>()
  const out: RetrievedChunk[] = []
  for (const c of chunks) {
    const norm = c.content.toLowerCase().replace(/\s+/g, ' ').trim()
    const hash = crypto.createHash('sha256').update(norm).digest('hex')
    if (seen.has(hash)) continue
    seen.add(hash)
    out.push(c)
  }
  return out
}

export async function retrievePassages(
  query: string,
  filters: RetrievalFilters,
  mode: RetrievalMode = 'hybrid',
  topK = 6
): Promise<RetrievalResult> {
  const start = Date.now()
  const candidateK = Math.max(topK, 24)
  let embLatencyMs = 0
  let rerankApplied = false
  let candidates: RetrievedChunk[] = []

  const runDense = async (): Promise<RetrievedChunk[]> => {
    const emb = await getEmbeddingProvider().embedTexts([query], true)
    embLatencyMs = emb.latencyMs
    const hits = await searchVectors(emb.vectors[0], filters, candidateK)
    return hits.map((h) => ({
      chunk_id: String(h.payload.chunk_id ?? h.id),
      document_id: String(h.payload.document_id ?? ''),
      document_title: String(h.payload.document_title ?? 'Untitled'),
      content: String(h.payload.content ?? ''),
      page_number: (h.payload.page_number as number | null) ?? null,
      section_title: (h.payload.section_title as string | null) || null,
      heading_path: (h.payload.heading_path as string | null) || null,
      source_location: h.payload.page_number ? `p.${h.payload.page_number}` : null,
      document_date: (h.payload.document_date as string | null) || null,
      document_type: (h.payload.document_type as string | null) || null,
      dense_score: Number(h.score.toFixed(4)),
      bm25_score: null,
      rrf_score: null,
      rerank_score: null,
      final_score: Number(h.score.toFixed(4)),
    }))
  }

  if (mode === 'bm25') {
    candidates = deduplicateChunks(bm25Search(query, filters, candidateK))
  } else if (mode === 'dense') {
    candidates = deduplicateChunks(await runDense())
  } else {
    const denseRes = await runDense().catch(() => [] as RetrievedChunk[])
    const bm25Res = bm25Search(query, filters, candidateK)
    candidates = deduplicateChunks(reciprocalRankFusion([denseRes, bm25Res]))
    if (mode === 'hybrid_rerank' && config.rerankerEnabled && candidates.length > 0) {
      try {
        const rr = await getEmbeddingProvider().rerank(query, candidates.map((c) => c.content))
        if (rr.enabled) {
          candidates = candidates
            .map((c, idx) => ({ ...c, rerank_score: rr.scores[idx], final_score: rr.scores[idx] }))
            .sort((a, b) => b.final_score - a.final_score)
          rerankApplied = true
        }
      } catch {
        // Fallback silently to RRF ranking
      }
    }
  }

  return {
    query,
    mode,
    latency_ms: Date.now() - start,
    embedding_latency_ms: embLatencyMs,
    rerank_applied: rerankApplied,
    candidates_considered: candidates.length,
    items: candidates.slice(0, topK),
  }
}

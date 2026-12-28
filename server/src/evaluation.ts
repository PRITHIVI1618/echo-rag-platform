import crypto from 'node:crypto'
import { getDb } from './db.js'
import { retrievePassages, type RetrievalMode } from './retrieval.js'

export interface BenchmarkCase {
  query: string
  expectedDocTitleSubstrings: string[]
}

export const DEFAULT_BENCHMARK_DATASET: BenchmarkCase[] = [
  {
    query: 'Why did Project Atlas fail and get rolled back?',
    expectedDocTitleSubstrings: ['atlas'],
  },
  {
    query: 'idempotency keys duplicate charges Kafka rebalance',
    expectedDocTitleSubstrings: ['atlas'],
  },
  {
    query: 'Why was global multi-region active-active PostgreSQL rejected?',
    expectedDocTitleSubstrings: ['multi-region', 'dr-2024-09'],
  },
  {
    query: 'regional read replicas edge caching SRE staffing',
    expectedDocTitleSubstrings: ['multi-region', 'dr-2024-09'],
  },
  {
    query: 'Project Horizon event-driven billing modernization proposal',
    expectedDocTitleSubstrings: ['horizon'],
  },
  {
    query: 'zero reconciliation risk PaymentRequested Kafka',
    expectedDocTitleSubstrings: ['horizon'],
  },
]

function isRelevant(docTitle: string, expectedSubstrings: string[]): boolean {
  const lower = docTitle.toLowerCase()
  return expectedSubstrings.some((sub) => lower.includes(sub.toLowerCase()))
}

function computeDcg(binaryRelevances: number[]): number {
  return binaryRelevances.reduce((sum, rel, idx) => sum + rel / Math.log2(idx + 2), 0)
}

export interface ModeEvaluationMetrics {
  mode: RetrievalMode
  recall_at_k: number
  precision_at_k: number
  mrr: number
  ndcg_at_k: number
  avg_latency_ms: number
  avg_embedding_latency_ms: number
  k: number
  dataset_size: number
  per_query: Array<{
    query: string
    hit_at_1: boolean
    first_relevant_rank: number | null
    latency_ms: number
    top_doc_title: string | null
  }>
}

export async function runEvaluationBenchmark(
  organizationId: string,
  opts: {
    modes?: RetrievalMode[]
    topK?: number
    runName?: string
  } = {}
): Promise<{
  run_name: string
  dataset_size: number
  k: number
  results: ModeEvaluationMetrics[]
}> {
  const modes: RetrievalMode[] = opts.modes?.length
    ? opts.modes
    : ['dense', 'bm25', 'hybrid', 'hybrid_rerank']
  const k = Math.max(1, Math.min(10, opts.topK ?? 3))
  const runName = opts.runName?.trim() || `Benchmark @${k} (${new Date().toISOString().slice(0, 16)})`
  const db = getDb()
  const now = new Date().toISOString()

  const insert = db.prepare(
    `INSERT INTO evaluation_records (
      id, organization_id, run_name, retrieval_mode, metrics_json, config_json, dataset_size, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )

  const results: ModeEvaluationMetrics[] = []
  for (const mode of modes) {
    let recallSum = 0
    let precisionSum = 0
    let mrrSum = 0
    let ndcgSum = 0
    let latencySum = 0
    let embLatencySum = 0
    const perQuery: ModeEvaluationMetrics['per_query'] = []

    for (const tc of DEFAULT_BENCHMARK_DATASET) {
      const ret = await retrievePassages(tc.query, { organization_id: organizationId }, mode, k)
      latencySum += ret.latency_ms
      embLatencySum += ret.embedding_latency_ms

      const rels = ret.items.map((item) => (isRelevant(item.document_title, tc.expectedDocTitleSubstrings) ? 1 : 0))
      const hitsCount = rels.reduce<number>((a, b) => a + b, 0)
      const firstRankIdx = rels.findIndex((r) => r === 1)
      const firstRank = firstRankIdx >= 0 ? firstRankIdx + 1 : null

      // Recall@K (hit rate for at least one relevant doc in top-K)
      recallSum += hitsCount > 0 ? 1 : 0
      precisionSum += ret.items.length > 0 ? hitsCount / k : 0
      mrrSum += firstRank !== null ? 1 / firstRank : 0

      const dcg = computeDcg(rels)
      const idealRels = [...rels].sort((a, b) => b - a)
      const idcg = computeDcg(idealRels)
      ndcgSum += idcg > 0 ? dcg / idcg : 0

      perQuery.push({
        query: tc.query,
        hit_at_1: firstRank === 1,
        first_relevant_rank: firstRank,
        latency_ms: ret.latency_ms,
        top_doc_title: ret.items[0]?.document_title ?? null,
      })
    }

    const n = DEFAULT_BENCHMARK_DATASET.length || 1
    const metrics: ModeEvaluationMetrics = {
      mode,
      recall_at_k: Number((recallSum / n).toFixed(4)),
      precision_at_k: Number((precisionSum / n).toFixed(4)),
      mrr: Number((mrrSum / n).toFixed(4)),
      ndcg_at_k: Number((ndcgSum / n).toFixed(4)),
      avg_latency_ms: Number((latencySum / n).toFixed(1)),
      avg_embedding_latency_ms: Number((embLatencySum / n).toFixed(1)),
      k,
      dataset_size: DEFAULT_BENCHMARK_DATASET.length,
      per_query: perQuery,
    }
    results.push(metrics)

    insert.run(
      crypto.randomUUID(),
      organizationId,
      runName,
      mode,
      JSON.stringify(metrics),
      JSON.stringify({ k }),
      DEFAULT_BENCHMARK_DATASET.length,
      now
    )
  }

  return {
    run_name: runName,
    dataset_size: DEFAULT_BENCHMARK_DATASET.length,
    k,
    results,
  }
}

export function listEvaluationRuns(organizationId: string) {
  const rows = getDb()
    .prepare('SELECT * FROM evaluation_records WHERE organization_id = ? ORDER BY created_at DESC LIMIT 40')
    .all(organizationId) as Array<Record<string, unknown>>

  return rows.map((r) => ({
    id: String(r.id),
    run_name: String(r.run_name),
    retrieval_mode: String(r.retrieval_mode),
    dataset_size: Number(r.dataset_size),
    metrics: JSON.parse(String(r.metrics_json || '{}')) as ModeEvaluationMetrics,
    config: JSON.parse(String(r.config_json || '{}')) as Record<string, unknown>,
    created_at: String(r.created_at),
  }))
}

export function getAnalyticsUsage(organizationId: string) {
  const db = getDb()
  const usageRow = db
    .prepare(
      `SELECT COUNT(*) AS total_calls,
              COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
              COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
              COALESCE(SUM(total_tokens), 0) AS total_tokens,
              COALESCE(AVG(latency_ms), 0) AS avg_latency_ms,
              COALESCE(SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END), 0) AS error_count
       FROM model_usage
       WHERE organization_id = ?`
    )
    .get(organizationId) as Record<string, number>

  const docsCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM documents WHERE organization_id = ?').get(organizationId) as { cnt: number }
  ).cnt
  const chunksCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM document_chunks WHERE organization_id = ?').get(organizationId) as { cnt: number }
  ).cnt

  const modeBreakdown = db
    .prepare(
      `SELECT retrieval_mode, COUNT(*) AS count
       FROM messages
       WHERE organization_id = ? AND role = 'assistant' AND retrieval_mode IS NOT NULL
       GROUP BY retrieval_mode`
    )
    .all(organizationId) as Array<{ retrieval_mode: string; count: number }>

  return {
    total_llm_calls: Number(usageRow.total_calls ?? 0),
    prompt_tokens: Number(usageRow.prompt_tokens ?? 0),
    completion_tokens: Number(usageRow.completion_tokens ?? 0),
    total_tokens: Number(usageRow.total_tokens ?? 0),
    avg_llm_latency_ms: Number(Number(usageRow.avg_latency_ms ?? 0).toFixed(1)),
    error_count: Number(usageRow.error_count ?? 0),
    total_documents: docsCount,
    total_chunks: chunksCount,
    retrieval_mode_usage: modeBreakdown,
  }
}

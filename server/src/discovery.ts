import crypto from 'node:crypto'
import { getDb } from './db.js'
import { retrievePassages, type RetrievedChunk } from './retrieval.js'

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were', 'have', 'has',
  'had', 'not', 'but', 'can', 'will', 'would', 'should', 'could', 'into', 'our', 'your',
  'their', 'been', 'also', 'more', 'than', 'when', 'where', 'which', 'what', 'about',
  'between', 'after', 'before', 'during', 'over', 'under', 'only', 'using', 'used', 'use',
  'section', 'date', 'author', 'department', 'project', 'document', 'summary', 'overview',
])

const SAFEGUARD_TERMS = [
  'idempotency',
  'rollback',
  'shadow-mode',
  'reconciliation',
  'dlq',
  'pagerduty',
  'escalation',
  'retry',
  'sharding',
  'consistency',
  'replication',
]

function extractMeaningfulTerms(text: string): Map<string, number> {
  const tokens = text.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? []
  const freq = new Map<string, number>()
  for (const t of tokens) {
    if (STOP_WORDS.has(t)) continue
    freq.set(t, (freq.get(t) ?? 0) + 1)
  }
  return freq
}

function classifyDiscoveryCategory(docType: string, content: string): string {
  const lower = content.toLowerCase()
  if (docType === 'post_mortem' || lower.includes('rolled back') || lower.includes('post-mortem')) {
    return 'past_failure'
  }
  if (docType === 'decision_record' || lower.includes('rejected')) {
    return 'rejected_decision'
  }
  if (docType === 'incident' || lower.includes('outage') || lower.includes('duplicate charge')) {
    return 'incident'
  }
  if (docType === 'policy') {
    return 'policy'
  }
  return 'related_experience'
}

export interface DiscoveryRecord {
  id: string
  source_document_id: string
  source_document_title: string
  related_document_id: string
  related_document_title: string
  related_document_type: string
  related_document_date: string | null
  category: string
  relevance_score: number
  explanation: string
  shared_terms: string[]
  differences: string[]
  supporting_passage: string
  source_location: string | null
  causal_claim: boolean
  created_at: string
}

export async function analyzeDocumentDiscoveries(
  organizationId: string,
  sourceDocumentId: string
): Promise<DiscoveryRecord[]> {
  const db = getDb()
  const sourceDoc = db
    .prepare('SELECT id, title, document_type FROM documents WHERE id = ? AND organization_id = ?')
    .get(sourceDocumentId, organizationId) as { id: string; title: string; document_type: string } | undefined

  if (!sourceDoc) {
    throw new Error('Document not found in your organization.')
  }

  const sourceChunks = db
    .prepare('SELECT content FROM document_chunks WHERE document_id = ? AND organization_id = ? ORDER BY chunk_index ASC LIMIT 12')
    .all(sourceDocumentId, organizationId) as Array<{ content: string }>

  if (!sourceChunks.length) {
    return []
  }

  const sourceText = `${sourceDoc.title}\n${sourceChunks.map((c) => c.content).join('\n')}`
  const sourceTerms = extractMeaningfulTerms(sourceText)
  const sourceLower = sourceText.toLowerCase()

  // Use a compact query fingerprint for hybrid retrieval
  const fingerprint = `${sourceDoc.title} ${sourceChunks.slice(0, 3).map((c) => c.content.slice(0, 350)).join(' ')}`
  const retrieval = await retrievePassages(
    fingerprint,
    { organization_id: organizationId },
    'hybrid',
    20
  )

  // Group best passage per related document (excluding source document itself)
  const byDoc = new Map<string, RetrievedChunk>()
  for (const hit of retrieval.items) {
    if (hit.document_id === sourceDocumentId) continue
    const existing = byDoc.get(hit.document_id)
    if (!existing || hit.final_score > existing.final_score) {
      byDoc.set(hit.document_id, hit)
    }
  }

  const now = new Date().toISOString()
  // Clear prior discoveries for this source doc so re-analysis stays fresh
  db.prepare('DELETE FROM proactive_discoveries WHERE organization_id = ? AND source_document_id = ?').run(
    organizationId,
    sourceDocumentId
  )

  const insertStmt = db.prepare(`
    INSERT INTO proactive_discoveries (
      id, organization_id, source_document_id, related_document_id, category,
      relevance_score, explanation, shared_terms_json, differences_json,
      supporting_passage, source_location, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const created: DiscoveryRecord[] = []
  for (const [relDocId, bestHit] of byDoc.entries()) {
    const relChunks = db
      .prepare('SELECT content FROM document_chunks WHERE document_id = ? AND organization_id = ? LIMIT 12')
      .all(relDocId, organizationId) as Array<{ content: string }>
    const relText = `${bestHit.document_title}\n${relChunks.map((c) => c.content).join('\n')}`
    const relTerms = extractMeaningfulTerms(relText)
    const relLower = relText.toLowerCase()

    const sharedScored: Array<[string, number]> = []
    for (const [term, sCount] of sourceTerms.entries()) {
      const rCount = relTerms.get(term)
      if (rCount) sharedScored.push([term, sCount + rCount])
    }
    sharedScored.sort((a, b) => b[1] - a[1])
    const topShared = sharedScored.slice(0, 10).map(([t]) => t)
    if (topShared.length === 0 && bestHit.final_score < 0.01) continue

    const differences: string[] = []
    for (const guard of SAFEGUARD_TERMS) {
      if (relLower.includes(guard) && !sourceLower.includes(guard)) {
        differences.push(`Related record references "${guard}", which does not appear in "${sourceDoc.title}".`)
      }
    }

    const category = classifyDiscoveryCategory(bestHit.document_type ?? 'other', relText)
    const explanation =
      category === 'past_failure'
        ? `Shares technical/domain context (${topShared.slice(0, 5).join(', ') || 'semantic overlap'}) with a previously documented failure or rollback. Similarity indicates relevance for review, not guaranteed causation.`
        : category === 'rejected_decision'
        ? `Shares domain context (${topShared.slice(0, 5).join(', ') || 'semantic overlap'}) with a historical decision record that rejected a related approach. Verify whether prior constraints still apply.`
        : `Shares key concepts (${topShared.slice(0, 5).join(', ') || 'semantic overlap'}) with another indexed institutional record. Review for cross-department lessons.`

    const id = crypto.randomUUID()
    insertStmt.run(
      id,
      organizationId,
      sourceDocumentId,
      relDocId,
      category,
      Number(bestHit.final_score.toFixed(4)),
      explanation,
      JSON.stringify(topShared),
      JSON.stringify(differences),
      bestHit.content.slice(0, 600),
      bestHit.source_location ?? (bestHit.page_number ? `p.${bestHit.page_number}` : null),
      now
    )

    created.push({
      id,
      source_document_id: sourceDocumentId,
      source_document_title: sourceDoc.title,
      related_document_id: relDocId,
      related_document_title: bestHit.document_title,
      related_document_type: bestHit.document_type ?? 'other',
      related_document_date: bestHit.document_date,
      category,
      relevance_score: Number(bestHit.final_score.toFixed(4)),
      explanation,
      shared_terms: topShared,
      differences,
      supporting_passage: bestHit.content.slice(0, 600),
      source_location: bestHit.source_location ?? (bestHit.page_number ? `p.${bestHit.page_number}` : null),
      causal_claim: false,
      created_at: now,
    })
  }

  return created.sort((a, b) => b.relevance_score - a.relevance_score)
}

export function listDiscoveries(
  organizationId: string,
  filters: { source_document_id?: string; category?: string } = {}
): DiscoveryRecord[] {
  const db = getDb()
  const where = ['p.organization_id = ?']
  const params: string[] = [organizationId]
  if (filters.source_document_id) {
    where.push('p.source_document_id = ?')
    params.push(filters.source_document_id)
  }
  if (filters.category) {
    where.push('p.category = ?')
    params.push(filters.category)
  }

  const rows = db
    .prepare(
      `SELECT p.*, sd.title AS source_document_title, rd.title AS related_document_title,
              rd.document_type AS related_document_type, rd.document_date AS related_document_date
       FROM proactive_discoveries p
       JOIN documents sd ON p.source_document_id = sd.id
       JOIN documents rd ON p.related_document_id = rd.id
       WHERE ${where.join(' AND ')}
       ORDER BY p.relevance_score DESC, p.created_at DESC`
    )
    .all(...params) as Array<Record<string, unknown>>

  return rows.map((r) => ({
    id: String(r.id),
    source_document_id: String(r.source_document_id),
    source_document_title: String(r.source_document_title),
    related_document_id: String(r.related_document_id),
    related_document_title: String(r.related_document_title),
    related_document_type: String(r.related_document_type),
    related_document_date: (r.related_document_date as string | null) ?? null,
    category: String(r.category),
    relevance_score: Number(r.relevance_score),
    explanation: String(r.explanation),
    shared_terms: JSON.parse(String(r.shared_terms_json || '[]')) as string[],
    differences: JSON.parse(String(r.differences_json || '[]')) as string[],
    supporting_passage: String(r.supporting_passage),
    source_location: (r.source_location as string | null) ?? null,
    causal_claim: false,
    created_at: String(r.created_at),
  }))
}

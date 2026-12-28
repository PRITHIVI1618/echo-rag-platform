import crypto from 'node:crypto'
import { getDb } from './db.js'
import { retrievePassages } from './retrieval.js'

const GAP_PATTERNS: Array<{
  gapType: string
  classification: 'absent_in_kb' | 'ambiguous' | 'unretrieved_possible'
  regex: RegExp
  title: string
  description: string
}> = [
  {
    gapType: 'missing_outcome',
    classification: 'absent_in_kb',
    regex: /outcome[^.\n]*not yet documented|outcome is unknown|result not recorded/i,
    title: 'Documented decision lacks recorded outcome',
    description: 'This record notes that the outcome of an adopted decision or rollout has not been documented in the indexed knowledge base.',
  },
  {
    gapType: 'missing_reference',
    classification: 'absent_in_kb',
    regex: /does not reference\s+[^.\n]+/i,
    title: 'Proposal omits relevant historical reference',
    description: 'A document explicitly lacks a reference to a prior related project or incident in the indexed knowledge base.',
  },
  {
    gapType: 'incomplete_analysis',
    classification: 'ambiguous',
    regex: /does not specify\s+[^.\n]+/i,
    title: 'Missing technical safeguard specification',
    description: 'A key implementation or safety mechanism is mentioned as unspecified in the indexed text.',
  },
  {
    gapType: 'missing_resolution',
    classification: 'absent_in_kb',
    regex: /root cause[^.\n]*(?:unknown|tbd|not determined)|resolution[^.\n]*(?:pending|tbd)/i,
    title: 'Unresolved incident or root cause',
    description: 'An incident or failure record leaves its resolution or root cause incomplete.',
  },
]

export function scanKnowledgeGaps(organizationId: string): {
  documents_scanned: number
  gaps_found: number
} {
  const db = getDb()
  const docs = db
    .prepare("SELECT id, title, document_type FROM documents WHERE organization_id = ? AND status = 'indexed'")
    .all(organizationId) as Array<{ id: string; title: string; document_type: string }>

  db.prepare("DELETE FROM knowledge_gaps WHERE organization_id = ? AND status = 'open'").run(organizationId)
  const insert = db.prepare(
    `INSERT INTO knowledge_gaps (
      id, organization_id, document_id, gap_type, title, description, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`
  )
  const now = new Date().toISOString()
  let found = 0

  for (const doc of docs) {
    const chunks = db
      .prepare('SELECT content FROM document_chunks WHERE document_id = ? AND organization_id = ? ORDER BY chunk_index ASC')
      .all(doc.id, organizationId) as Array<{ content: string }>
    const fullText = chunks.map((c) => c.content).join('\n')

    for (const pat of GAP_PATTERNS) {
      const m = fullText.match(pat.regex)
      if (!m) continue
      const excerpt = m[0].slice(0, 280)
      insert.run(
        crypto.randomUUID(),
        organizationId,
        doc.id,
        pat.gapType,
        `${pat.title}: ${doc.title}`,
        `${pat.description} Classification: ${pat.classification}. Excerpt: "${excerpt}"`,
        now
      )
      found++
    }
  }

  return { documents_scanned: docs.length, gaps_found: found }
}

export function listKnowledgeGaps(organizationId: string, statusFilter?: string) {
  const db = getDb()
  const where = ['g.organization_id = ?']
  const params: string[] = [organizationId]
  if (statusFilter) {
    where.push('g.status = ?')
    params.push(statusFilter)
  }
  return db
    .prepare(
      `SELECT g.*, d.title AS document_title
       FROM knowledge_gaps g
       LEFT JOIN documents d ON g.document_id = d.id
       WHERE ${where.join(' AND ')}
       ORDER BY g.created_at DESC`
    )
    .all(...params)
}

export function updateGapStatus(
  organizationId: string,
  gapId: string,
  status: 'open' | 'acknowledged' | 'resolved' | 'dismissed'
): boolean {
  const res = getDb()
    .prepare('UPDATE knowledge_gaps SET status = ? WHERE id = ? AND organization_id = ?')
    .run(status, gapId, organizationId)
  return res.changes > 0
}

export function listEvidenceAudit(organizationId: string) {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT m.id, m.conversation_id, m.content, m.intent, m.retrieval_mode,
              m.insufficient_evidence, m.model_name, m.created_at,
              (SELECT COUNT(*) FROM citations c WHERE c.message_id = m.id) AS citation_count
       FROM messages m
       WHERE m.organization_id = ? AND m.role = 'assistant'
       ORDER BY m.created_at DESC
       LIMIT 50`
    )
    .all(organizationId) as Array<Record<string, unknown>>

  return rows.map((r) => {
    const insufficient = Boolean(r.insufficient_evidence)
    const citCount = Number(r.citation_count ?? 0)
    const classification = insufficient
      ? 'insufficient_evidence'
      : citCount >= 2
      ? 'supported_synthesis'
      : citCount === 1
      ? 'directly_documented_fact'
      : 'unverified_assumption'
    return {
      ...r,
      insufficient_evidence: insufficient,
      citation_count: citCount,
      classification,
      citation_verified: citCount > 0,
    }
  })
}

const RISK_PATTERNS = ['kafka', 'idempotency', 'duplicate charge', 'reconciliation', 'retry', 'active-active', 'rollback', 'outage']

export function analyzeRecurringMistakes(organizationId: string) {
  const db = getDb()
  const docs = db
    .prepare("SELECT id, title, document_type, document_date FROM documents WHERE organization_id = ? AND status = 'indexed'")
    .all(organizationId) as Array<{ id: string; title: string; document_type: string; document_date: string | null }>

  const docSignals = docs.map((d) => {
    const chunks = db
      .prepare('SELECT content FROM document_chunks WHERE document_id = ? AND organization_id = ?')
      .all(d.id, organizationId) as Array<{ content: string }>
    const text = `${d.title}\n${chunks.map((c) => c.content).join('\n')}`.toLowerCase()
    const matched = RISK_PATTERNS.filter((p) => text.includes(p))
    return { ...d, matched }
  })

  const clusters: Array<{
    pattern: string
    documents: Array<{ id: string; title: string; document_type: string; document_date: string | null }>
    distinction_note: string
  }> = []

  for (const pat of RISK_PATTERNS) {
    const matching = docSignals.filter((d) => d.matched.includes(pat))
    if (matching.length >= 2) {
      clusters.push({
        pattern: pat,
        documents: matching.map((m) => ({
          id: m.id,
          title: m.title,
          document_type: m.document_type,
          document_date: m.document_date,
        })),
        distinction_note:
          'Shared symptom or technical risk term detected across multiple documents — verify manually whether root causes are genuinely identical.',
      })
    }
  }

  return { documents_analyzed: docs.length, patterns: clusters }
}

export async function runWhatIfExploration(organizationId: string, scenario: string) {
  const retrieval = await retrievePassages(scenario, { organization_id: organizationId }, 'hybrid', 6)
  const documentedRisks = retrieval.items
    .filter((c) => /fail|rolled back|reject|duplicate|drift|risk|outage/i.test(c.content))
    .map((c) => ({
      document_id: c.document_id,
      document_title: c.document_title,
      document_date: c.document_date,
      excerpt: c.content.slice(0, 350),
    }))

  return {
    scenario,
    evidence_basis: retrieval.items.map((c) => ({
      document_id: c.document_id,
      document_title: c.document_title,
      document_type: c.document_type,
      document_date: c.document_date,
      section_title: c.section_title,
      relevance_score: c.final_score,
      excerpt: c.content.slice(0, 400),
    })),
    documented_risks: documentedRisks,
    hypothetical_note:
      'These historical passages highlight documented precedents and risks relevant to your scenario. They are NOT guaranteed predictions — compare differences between historical context and your current project constraints.',
    has_evidence: retrieval.items.length > 0,
  }
}

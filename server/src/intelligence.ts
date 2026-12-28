import crypto from 'node:crypto'
import { getDb } from './db.js'

const DATE_RE = /\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/g

const RESOLUTION_STATUSES = new Set([
  'needs_investigation',
  'confirmed',
  'resolved',
  'outdated',
  'context_dependent',
  'false_positive',
])

export function isValidResolutionStatus(val: string): boolean {
  return RESOLUTION_STATUSES.has(val)
}

function classifyEventType(text: string): string {
  const l = text.toLowerCase()
  if (l.includes('rolled back') || l.includes('failed') || l.includes('halted')) return 'failure'
  if (l.includes('duplicate charge') || l.includes('outage') || l.includes('rebalance') || l.includes('incident')) return 'incident'
  if (l.includes('rejected') || l.includes('approved') || l.includes('greenlit') || l.includes('decision')) return 'decision'
  if (l.includes('policy')) return 'policy_change'
  if (l.includes('lesson')) return 'lesson'
  return 'milestone'
}

export function extractTimelineAll(organizationId: string): {
  documents_processed: number
  events_created: number
} {
  const db = getDb()
  const docs = db
    .prepare("SELECT id, title, document_date, document_type FROM documents WHERE organization_id = ? AND status = 'indexed'")
    .all(organizationId) as Array<{ id: string; title: string; document_date: string | null; document_date_norm?: string; document_type: string }>

  db.prepare('DELETE FROM historical_events WHERE organization_id = ?').run(organizationId)

  const insert = db.prepare(
    `INSERT INTO historical_events (
      id, organization_id, document_id, event_type, title, description, event_date, document_date, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  const now = new Date().toISOString()
  let created = 0

  for (const doc of docs) {
    const chunks = db
      .prepare('SELECT content FROM document_chunks WHERE document_id = ? AND organization_id = ? ORDER BY chunk_index ASC')
      .all(doc.id, organizationId) as Array<{ content: string }>

    const seenKeys = new Set<string>()
    const docDateOnly = doc.document_date ? doc.document_date.slice(0, 10) : null

    for (const chunk of chunks) {
      const lines = chunk.content.split(/\r?\n/)
      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line || line.startsWith('| ---')) continue
        const matches = Array.from(line.matchAll(DATE_RE))
        if (!matches.length) continue

        // Handle markdown table row: | 2024-01-19 | Event | Impact |
        let eventDate = matches[0][1]
        let description = line
        if (line.startsWith('|') && line.endsWith('|')) {
          const cols = line.split('|').map((c) => c.trim()).filter(Boolean)
          if (cols.length >= 2 && /^\d{4}-\d{2}-\d{2}$/.test(cols[0])) {
            eventDate = cols[0]
            description = cols.slice(1).join(' — ')
          }
        }
        // Skip header metadata lines like "Date: 2024-03-18"
        if (/^date\s*:/i.test(line)) continue
        if (description.length < 12) continue

        const key = `${eventDate}::${description.slice(0, 60).toLowerCase()}`
        if (seenKeys.has(key)) continue
        seenKeys.add(key)

        const eventType = classifyEventType(description)
        const title = description.length > 90 ? `${description.slice(0, 87)}…` : description
        insert.run(
          crypto.randomUUID(),
          organizationId,
          doc.id,
          eventType,
          title,
          description.slice(0, 600),
          eventDate,
          docDateOnly,
          now
        )
        created++
      }
    }
  }

  return { documents_processed: docs.length, events_created: created }
}

export function listTimeline(organizationId: string, eventType?: string) {
  const db = getDb()
  const where = ['e.organization_id = ?']
  const params: string[] = [organizationId]
  if (eventType) {
    where.push('e.event_type = ?')
    params.push(eventType)
  }
  const rows = db
    .prepare(
      `SELECT e.*, d.title AS document_title, d.document_type
       FROM historical_events e
       JOIN documents d ON e.document_id = d.id
       WHERE ${where.join(' AND ')}
       ORDER BY COALESCE(e.event_date, e.document_date, e.created_at) ASC`
    )
    .all(...params) as Array<Record<string, unknown>>

  return rows.map((r) => {
    const evDate = r.event_date ? String(r.event_date) : null
    const docDate = r.document_date ? String(r.document_date) : null
    const hasDateConflict = Boolean(evDate && docDate && evDate > docDate)
    return {
      ...r,
      has_date_conflict: hasDateConflict,
    }
  })
}

const CONTRADICTION_RULES: Array<{
  name: string
  topicTerms: string[]
  positiveClaim: RegExp
  negativeEvidence: RegExp
  explanation: string
}> = [
  {
    name: 'reconciliation_risk_conflict',
    topicTerms: ['kafka', 'billing', 'payment', 'reconciliation', 'checkout'],
    positiveClaim: /zero reconciliation risk|no reconciliation risk|no risk/i,
    negativeEvidence: /reconciliation drift|duplicate[- ]charge|rolled back/i,
    explanation:
      'One document claims minimal or zero reconciliation risk on a payment/async architecture, while another document on the same topic records reconciliation drift, duplicate charges, or a rollback.',
  },
  {
    name: 'architecture_recommendation_conflict',
    topicTerms: ['multi-region', 'active-active', 'postgresql', 'database'],
    positiveClaim: /adopt(?:ed|ing)?\s+(?:global\s+)?multi-region active-active|recommend(?:s|ed)?\s+active-active/i,
    negativeEvidence: /rejected\s+multi-region active-active/i,
    explanation:
      'One document recommends adopting multi-region active-active writes, while a decision record explicitly rejected that approach.',
  },
  {
    name: 'safeguard_omission_conflict',
    topicTerms: ['kafka', 'event-driven', 'settlement', 'payment'],
    positiveClaim: /retries occur automatically|async processing is faster/i,
    negativeEvidence: /never migrate financial settlement flows to async messaging without end-to-end idempotency/i,
    explanation:
      'A proposal advocates automatic retries on async payment processing, whereas a prior post-mortem explicitly warns against migrating settlement flows without atomic idempotency keys.',
  },
]

function extractMatchingSentence(text: string, re: RegExp): string | null {
  const m = text.match(re)
  if (!m || m.index === undefined) return null
  const start = Math.max(0, m.index - 80)
  const end = Math.min(text.length, m.index + m[0].length + 140)
  return text.slice(start, end).replace(/\s+/g, ' ').trim()
}

export function scanContradictions(organizationId: string): {
  documents_scanned: number
  contradictions_found: number
} {
  const db = getDb()
  const docs = db
    .prepare("SELECT id, title, document_date FROM documents WHERE organization_id = ? AND status = 'indexed'")
    .all(organizationId) as Array<{ id: string; title: string; document_date: string | null }>

  const docTexts = docs.map((d) => {
    const chunks = db
      .prepare('SELECT content FROM document_chunks WHERE document_id = ? AND organization_id = ? ORDER BY chunk_index ASC')
      .all(d.id, organizationId) as Array<{ content: string }>
    return { ...d, text: `${d.title}\n${chunks.map((c) => c.content).join('\n')}` }
  })

  // Preserve resolved/confirmed items? For simplicity in clean re-scans, clear only needs_investigation
  db.prepare("DELETE FROM contradictions WHERE organization_id = ? AND resolution_status = 'needs_investigation'").run(
    organizationId
  )

  const existingPairs = new Set<string>()
  const prevRows = db
    .prepare('SELECT doc_a_id, doc_b_id, explanation FROM contradictions WHERE organization_id = ?')
    .all(organizationId) as Array<{ doc_a_id: string; doc_b_id: string; explanation: string }>
  for (const r of prevRows) {
    existingPairs.add(`${r.doc_a_id}::${r.doc_b_id}::${r.explanation}`)
  }

  const insert = db.prepare(
    `INSERT INTO contradictions (
      id, organization_id, doc_a_id, doc_b_id, statement_a, statement_b, explanation, resolution_status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'needs_investigation', ?)`
  )
  const now = new Date().toISOString()
  let found = 0

  for (let i = 0; i < docTexts.length; i++) {
    for (let j = 0; j < docTexts.length; j++) {
      if (i === j) continue
      const a = docTexts[i]
      const b = docTexts[j]
      const aLower = a.text.toLowerCase()
      const bLower = b.text.toLowerCase()

      for (const rule of CONTRADICTION_RULES) {
        const sharedTopic = rule.topicTerms.some((t) => aLower.includes(t) && bLower.includes(t))
        if (!sharedTopic) continue
        const stmtA = extractMatchingSentence(a.text, rule.positiveClaim)
        const stmtB = extractMatchingSentence(b.text, rule.negativeEvidence)
        if (!stmtA || !stmtB) continue

        const key = `${a.id}::${b.id}::${rule.explanation}`
        if (existingPairs.has(key)) continue
        existingPairs.add(key)

        insert.run(
          crypto.randomUUID(),
          organizationId,
          a.id,
          b.id,
          stmtA,
          stmtB,
          `[${rule.name}] ${rule.explanation}`,
          now
        )
        found++
      }
    }
  }

  return { documents_scanned: docs.length, contradictions_found: found }
}

export function listContradictions(organizationId: string, statusFilter?: string) {
  const db = getDb()
  const where = ['c.organization_id = ?']
  const params: string[] = [organizationId]
  if (statusFilter) {
    where.push('c.resolution_status = ?')
    params.push(statusFilter)
  }
  return db
    .prepare(
      `SELECT c.*, da.title AS doc_a_title, da.document_date AS doc_a_date,
              db2.title AS doc_b_title, db2.document_date AS doc_b_date
       FROM contradictions c
       JOIN documents da ON c.doc_a_id = da.id
       JOIN documents db2 ON c.doc_b_id = db2.id
       WHERE ${where.join(' AND ')}
       ORDER BY c.created_at DESC`
    )
    .all(...params)
}

export function updateContradictionStatus(organizationId: string, id: string, status: string): boolean {
  const result = getDb()
    .prepare('UPDATE contradictions SET resolution_status = ? WHERE id = ? AND organization_id = ?')
    .run(status, id, organizationId)
  return result.changes > 0
}

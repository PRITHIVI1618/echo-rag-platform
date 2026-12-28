import crypto from 'node:crypto'
import { getDb } from './db.js'

const TECH_TERMS = [
  'Kafka',
  'PostgreSQL',
  'Redis',
  'Kubernetes',
  'PagerDuty',
  'idempotency keys',
  'read replicas',
  'active-active',
  'shadow-mode',
  'dead-letter queue',
  'DLQ',
  'reconciliation',
  'regional sharding',
  'edge caching',
]

const PROJECT_RE = /\b(Project\s+[A-Z][A-Za-z0-9-]+|DR-\d{4}-\d+)\b/g

function docTypeToEntityType(docType: string): string {
  if (docType === 'decision_record') return 'decision'
  if (docType === 'incident') return 'incident'
  if (docType === 'post_mortem') return 'incident'
  if (docType === 'policy') return 'policy'
  if (docType === 'proposal') return 'project'
  return 'project'
}

function ensureEntity(
  orgId: string,
  name: string,
  entityType: string,
  docId: string,
  description: string | null = null
): string {
  const db = getDb()
  const normName = name.trim()
  const existing = db
    .prepare('SELECT id FROM extracted_entities WHERE organization_id = ? AND name = ? AND entity_type = ?')
    .get(orgId, normName, entityType) as { id: string } | undefined
  if (existing) return existing.id

  const id = crypto.randomUUID()
  db.prepare(
    `INSERT INTO extracted_entities (id, organization_id, document_id, name, entity_type, description, extraction_method, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'deterministic', ?)`
  ).run(id, orgId, docId, normName, entityType, description, new Date().toISOString())
  return id
}

function ensureEdge(
  orgId: string,
  sourceId: string,
  targetId: string,
  relationshipType: string,
  evidence: string,
  sourceDocumentId: string
): boolean {
  if (sourceId === targetId) return false
  const db = getDb()
  const exists = db
    .prepare(
      `SELECT id FROM graph_edges
       WHERE organization_id = ? AND source_entity_id = ? AND target_entity_id = ?
         AND relationship_type = ? AND source_document_id = ?`
    )
    .get(orgId, sourceId, targetId, relationshipType, sourceDocumentId)
  if (exists) return false

  db.prepare(
    `INSERT INTO graph_edges (
      id, organization_id, source_entity_id, target_entity_id, relationship_type,
      supporting_evidence, source_document_id, extraction_method, verification_status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'deterministic', 'unverified', ?)`
  ).run(
    crypto.randomUUID(),
    orgId,
    sourceId,
    targetId,
    relationshipType,
    evidence.slice(0, 500),
    sourceDocumentId,
    new Date().toISOString()
  )
  return true
}

function snippetAround(text: string, term: string): string {
  const idx = text.toLowerCase().indexOf(term.toLowerCase())
  if (idx === -1) return text.slice(0, 260)
  const start = Math.max(0, idx - 80)
  const end = Math.min(text.length, idx + term.length + 140)
  return text.slice(start, end).trim()
}

export function extractGraphForDocument(organizationId: string, documentId: string): {
  document_id: string
  edges_created: number
} {
  const db = getDb()
  const doc = db
    .prepare('SELECT id, title, document_type, department_id FROM documents WHERE id = ? AND organization_id = ?')
    .get(documentId, organizationId) as { id: string; title: string; document_type: string; department_id: string | null } | undefined
  if (!doc) throw new Error('Document not found in your organization.')

  const chunks = db
    .prepare('SELECT content, section_title FROM document_chunks WHERE document_id = ? AND organization_id = ? ORDER BY chunk_index ASC')
    .all(documentId, organizationId) as Array<{ content: string; section_title: string | null }>

  if (!chunks.length) return { document_id: documentId, edges_created: 0 }

  // Clear previously extracted edges from this document for idempotency
  db.prepare('DELETE FROM graph_edges WHERE organization_id = ? AND source_document_id = ?').run(
    organizationId,
    documentId
  )

  const docEntityName = doc.title.split(/[—–:]/)[0].trim().slice(0, 80) || doc.title
  const docEntityType = docTypeToEntityType(doc.document_type)
  const docEntityId = ensureEntity(organizationId, docEntityName, docEntityType, doc.id, doc.title)
  const fullText = chunks.map((c) => c.content).join('\n\n')
  const fullLower = fullText.toLowerCase()

  let edgesCreated = 0

  // 1. Named projects / decision records referenced inside this document
  const seenRefs = new Set<string>()
  for (const match of fullText.matchAll(PROJECT_RE)) {
    const refName = match[1].trim()
    if (seenRefs.has(refName.toLowerCase()) || refName.toLowerCase() === docEntityName.toLowerCase()) continue
    seenRefs.add(refName.toLowerCase())
    const refType = refName.startsWith('DR-') ? 'decision' : 'project'
    const refEntityId = ensureEntity(organizationId, refName, refType, doc.id)
    if (
      ensureEdge(
        organizationId,
        docEntityId,
        refEntityId,
        'references',
        snippetAround(fullText, refName),
        doc.id
      )
    ) {
      edgesCreated++
    }
  }

  // 2. Technologies / approaches explicitly mentioned in chunks
  for (const tech of TECH_TERMS) {
    if (!fullLower.includes(tech.toLowerCase())) continue
    const techId = ensureEntity(organizationId, tech, 'technology', doc.id)
    let rel = 'uses_or_mentions'
    if (fullLower.includes('rejected') && snippetAround(fullText, tech).toLowerCase().includes('reject')) {
      rel = 'rejected_approach'
    } else if (fullLower.includes('rolled back') || doc.document_type === 'post_mortem') {
      rel = 'involved_in_failure'
    } else if (doc.document_type === 'proposal') {
      rel = 'proposes'
    }
    if (ensureEdge(organizationId, docEntityId, techId, rel, snippetAround(fullText, tech), doc.id)) {
      edgesCreated++
    }
  }

  // 3. Explicit outcome / lesson nodes
  if (fullLower.includes('rolled back')) {
    const outId = ensureEntity(organizationId, 'Rollback Outcome', 'outcome', doc.id)
    if (ensureEdge(organizationId, docEntityId, outId, 'resulted_in', snippetAround(fullText, 'rolled back'), doc.id)) {
      edgesCreated++
    }
  }
  if (fullLower.includes('duplicate charge')) {
    const incId = ensureEntity(organizationId, 'Duplicate Charge Incident', 'incident', doc.id)
    if (ensureEdge(organizationId, docEntityId, incId, 'caused_or_reported', snippetAround(fullText, 'duplicate charge'), doc.id)) {
      edgesCreated++
    }
  }

  return { document_id: documentId, edges_created: edgesCreated }
}

export function extractGraphForAllDocuments(organizationId: string): {
  documents_processed: number
  total_edges_created: number
} {
  const docs = getDb()
    .prepare("SELECT id FROM documents WHERE organization_id = ? AND status = 'indexed'")
    .all(organizationId) as Array<{ id: string }>

  let totalEdges = 0
  for (const d of docs) {
    totalEdges += extractGraphForDocument(organizationId, d.id).edges_created
  }
  return { documents_processed: docs.length, total_edges_created: totalEdges }
}

export function getGraphData(
  organizationId: string,
  filters: { entity_type?: string; relationship_type?: string } = {}
) {
  const db = getDb()
  const edgeWhere = ['e.organization_id = ?']
  const edgeParams: string[] = [organizationId]
  if (filters.relationship_type) {
    edgeWhere.push('e.relationship_type = ?')
    edgeParams.push(filters.relationship_type)
  }

  const edges = db
    .prepare(
      `SELECT e.*, sd.title AS source_document_title,
              se.name AS source_name, se.entity_type AS source_type,
              te.name AS target_name, te.entity_type AS target_type
       FROM graph_edges e
       JOIN documents sd ON e.source_document_id = sd.id
       JOIN extracted_entities se ON e.source_entity_id = se.id
       JOIN extracted_entities te ON e.target_entity_id = te.id
       WHERE ${edgeWhere.join(' AND ')}
       ORDER BY e.created_at DESC`
    )
    .all(...edgeParams) as Array<Record<string, unknown>>

  const filteredEdges = filters.entity_type
    ? edges.filter((e) => e.source_type === filters.entity_type || e.target_type === filters.entity_type)
    : edges

  const nodeMap = new Map<string, { id: string; label: string; entity_type: string; description: string | null; document_id: string | null }>()
  for (const e of filteredEdges) {
    if (!nodeMap.has(String(e.source_entity_id))) {
      nodeMap.set(String(e.source_entity_id), {
        id: String(e.source_entity_id),
        label: String(e.source_name),
        entity_type: String(e.source_type),
        description: null,
        document_id: String(e.source_document_id),
      })
    }
    if (!nodeMap.has(String(e.target_entity_id))) {
      nodeMap.set(String(e.target_entity_id), {
        id: String(e.target_entity_id),
        label: String(e.target_name),
        entity_type: String(e.target_type),
        description: null,
        document_id: String(e.source_document_id),
      })
    }
  }

  return {
    nodes: Array.from(nodeMap.values()),
    edges: filteredEdges.map((e) => ({
      id: String(e.id),
      source: String(e.source_entity_id),
      target: String(e.target_entity_id),
      relationship_type: String(e.relationship_type),
      supporting_evidence: String(e.supporting_evidence),
      source_document_id: String(e.source_document_id),
      source_document_title: String(e.source_document_title),
      extraction_method: String(e.extraction_method),
      verification_status: String(e.verification_status),
      created_at: String(e.created_at),
    })),
    stats: {
      node_count: nodeMap.size,
      edge_count: filteredEdges.length,
    },
  }
}

export function updateRelationshipStatus(
  organizationId: string,
  edgeId: string,
  status: 'unverified' | 'verified' | 'rejected'
): boolean {
  const result = getDb()
    .prepare('UPDATE graph_edges SET verification_status = ? WHERE id = ? AND organization_id = ?')
    .run(status, edgeId, organizationId)
  return result.changes > 0
}

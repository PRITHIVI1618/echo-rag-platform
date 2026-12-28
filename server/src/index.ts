import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import cors from 'cors'
import multer from 'multer'
import { config } from './config.js'
import { checkDbHealth, getDb } from './db.js'
import { analyzeDocumentDiscoveries, listDiscoveries } from './discovery.js'
import { extractGraphForAllDocuments, extractGraphForDocument, getGraphData, updateRelationshipStatus } from './graph.js'
import {
  extractTimelineAll,
  isValidResolutionStatus,
  listContradictions,
  listTimeline,
  scanContradictions,
  updateContradictionStatus,
} from './intelligence.js'
import {
  analyzeRecurringMistakes,
  listEvidenceAudit,
  listKnowledgeGaps,
  runWhatIfExploration,
  scanKnowledgeGaps,
  updateGapStatus,
} from './knowledgeIntel.js'
import { getAnalyticsUsage, listEvaluationRuns, runEvaluationBenchmark } from './evaluation.js'
import { getEmbeddingProvider } from './embeddingClient.js'
import { ALLOWED_DOC_TYPES, processDocument, sanitizeFilename, validateUpload } from './ingestion.js'
import {
  buildMessages,
  classifyIntent,
  detectInsufficient,
  extractVerifiedCitations,
  getGroqClient,
  persistConversationTurn,
} from './rag.js'
import { retrievePassages, type RetrievalMode } from './retrieval.js'
import { createAccessToken, hashPassword, requireAuth, verifyPassword, type AuthRequest } from './security.js'
import { checkVectorHealth, deleteVectorsByDocument } from './vectorStore.js'

export function createApp() {
  const app = express()
  app.use(cors({ origin: config.corsOrigins, credentials: true }))
  app.use(express.json({ limit: '5mb' }))

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxUploadSizeMb * 1024 * 1024 },
  })

  const api = express.Router()

  // --- Health ---
  api.get('/health', async (_req, res) => {
    const dbHealth = checkDbHealth()
    const vecHealth = await checkVectorHealth()
    const embHealth = await getEmbeddingProvider().health()
    res.json({
      app: config.appName,
      environment: config.appEnv,
      runtime: 'node.js/typescript',
      status: dbHealth.status === 'ok' && vecHealth.status === 'ok' ? 'ok' : 'degraded',
      database: dbHealth,
      qdrant: vecHealth,
      embeddings: {
        ...embHealth,
        reranker_enabled: config.rerankerEnabled,
        reranker_model: config.rerankerModel,
      },
      llm: {
        provider: 'groq',
        model: config.groqModel,
        configured: config.groqConfigured,
      },
    })
  })

  // --- Auth ---
  api.post('/auth/register', (req, res) => {
    const { organization_name, full_name, email, password } = req.body ?? {}
    if (!organization_name || !full_name || !email || !password || String(password).length < 8) {
      res.status(400).json({ detail: 'Valid organization_name, full_name, email, and password (min 8 chars) are required.' })
      return
    }
    const db = getDb()
    const normEmail = String(email).toLowerCase().trim()
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normEmail)
    if (existing) {
      res.status(409).json({ detail: 'An account with this email already exists.' })
      return
    }
    const baseSlug = String(organization_name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'org'
    let slug = baseSlug
    let i = 1
    while (db.prepare('SELECT id FROM organizations WHERE slug = ?').get(slug)) {
      i++
      slug = `${baseSlug}-${i}`
    }
    const now = new Date().toISOString()
    const orgId = crypto.randomUUID()
    const userId = crypto.randomUUID()
    db.prepare('INSERT INTO organizations (id, name, slug, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      orgId,
      String(organization_name).trim(),
      slug,
      '{}',
      now,
      now
    )
    db.prepare('INSERT INTO users (id, organization_id, email, full_name, hashed_password, role, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      userId,
      orgId,
      normEmail,
      String(full_name).trim(),
      hashPassword(String(password)),
      'admin',
      1,
      now,
      now
    )
    const token = createAccessToken(userId, orgId, 'admin')
    res.status(201).json({
      access_token: token,
      token_type: 'bearer',
      expires_in_minutes: config.jwtExpireMinutes,
      user: {
        id: userId,
        email: normEmail,
        full_name: String(full_name).trim(),
        role: 'admin',
        organization_id: orgId,
        organization_name: String(organization_name).trim(),
        is_active: true,
        created_at: now,
      },
    })
  })

  api.post('/auth/login', (req, res) => {
    const { email, password } = req.body ?? {}
    const db = getDb()
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email ?? '').toLowerCase().trim()) as Record<string, unknown> | undefined
    if (!user || !verifyPassword(String(password ?? ''), String(user.hashed_password))) {
      res.status(401).json({ detail: 'Invalid email or password.' })
      return
    }
    const org = db.prepare('SELECT name FROM organizations WHERE id = ?').get(String(user.organization_id)) as { name?: string } | undefined
    const token = createAccessToken(String(user.id), String(user.organization_id), String(user.role))
    res.json({
      access_token: token,
      token_type: 'bearer',
      expires_in_minutes: config.jwtExpireMinutes,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
        organization_id: user.organization_id,
        organization_name: org?.name ?? null,
        is_active: Boolean(user.is_active),
        created_at: user.created_at,
      },
    })
  })

  api.get('/auth/me', requireAuth, (req: AuthRequest, res) => {
    const db = getDb()
    const org = db.prepare('SELECT name FROM organizations WHERE id = ?').get(req.user!.organization_id) as { name?: string } | undefined
    res.json({
      id: req.user!.id,
      email: req.user!.email,
      full_name: req.user!.full_name,
      role: req.user!.role,
      organization_id: req.user!.organization_id,
      organization_name: org?.name ?? null,
      is_active: Boolean(req.user!.is_active),
      created_at: req.user!.created_at,
    })
  })

  // --- Dashboard ---
  api.get('/dashboard/metrics', requireAuth, (req: AuthRequest, res) => {
    const db = getDb()
    const orgId = req.user!.organization_id
    const statusRows = db
      .prepare('SELECT status, COUNT(*) as cnt FROM documents WHERE organization_id = ? GROUP BY status')
      .all(orgId) as Array<{ status: string; cnt: number }>
    const status_breakdown: Record<string, number> = {}
    let total_documents = 0
    for (const r of statusRows) {
      status_breakdown[r.status] = r.cnt
      total_documents += r.cnt
    }
    const countOne = (sql: string, ...args: string[]) =>
      ((db.prepare(sql).get(...args) as { cnt: number } | undefined)?.cnt ?? 0)

    const recent = db
      .prepare('SELECT id, title, document_type, status, created_at FROM documents WHERE organization_id = ? ORDER BY created_at DESC LIMIT 8')
      .all(orgId)

    res.json({
      total_documents,
      indexed_documents: status_breakdown.indexed ?? 0,
      processing_documents:
        (status_breakdown.uploaded ?? 0) +
        (status_breakdown.processing ?? 0) +
        (status_breakdown.extracted ?? 0) +
        (status_breakdown.embedding ?? 0),
      failed_documents: status_breakdown.failed ?? 0,
      total_chunks: countOne('SELECT COUNT(*) as cnt FROM document_chunks WHERE organization_id = ?', orgId),
      historical_incidents: countOne("SELECT COUNT(*) as cnt FROM historical_events WHERE organization_id = ? AND event_type IN ('incident', 'failure')", orgId),
      discovered_relationships: countOne('SELECT COUNT(*) as cnt FROM graph_edges WHERE organization_id = ?', orgId),
      unresolved_contradictions: countOne("SELECT COUNT(*) as cnt FROM contradictions WHERE organization_id = ? AND resolution_status IN ('needs_investigation', 'confirmed')", orgId),
      knowledge_gaps: countOne("SELECT COUNT(*) as cnt FROM knowledge_gaps WHERE organization_id = ? AND status = 'open'", orgId),
      conversations_count: countOne('SELECT COUNT(*) as cnt FROM conversations WHERE organization_id = ?', orgId),
      recent_documents: recent,
      status_breakdown,
    })
  })

  // --- Documents ---
  const formatDocDetail = (docId: string, orgId: string) => {
    const db = getDb()
    const doc = db.prepare('SELECT * FROM documents WHERE id = ? AND organization_id = ?').get(docId, orgId) as Record<string, unknown> | undefined
    if (!doc) return null
    const chunkCount = (db.prepare('SELECT COUNT(*) as cnt FROM document_chunks WHERE document_id = ?').get(docId) as { cnt: number }).cnt
    const versions = db.prepare('SELECT id, version_number, sha256_hash, change_summary, created_at FROM document_versions WHERE document_id = ? ORDER BY version_number DESC').all(docId)
    return {
      ...doc,
      chunk_count: chunkCount,
      metadata_json: JSON.parse(String(doc.metadata_json || '{}')),
      versions,
    }
  }

  api.post('/documents/upload', requireAuth, upload.single('file'), async (req: AuthRequest, res) => {
    const file = req.file
    if (!file) {
      res.status(400).json({ detail: 'File is required.' })
      return
    }
    const docType = String(req.body?.document_type ?? 'other')
    if (!ALLOWED_DOC_TYPES.has(docType)) {
      res.status(400).json({ detail: `Invalid document_type '${docType}'.` })
      return
    }
    let ext: string
    let sha256: string
    try {
      const v = validateUpload(file.originalname, file.buffer)
      ext = v.ext
      sha256 = v.sha256
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : 'Validation failed' })
      return
    }

    const db = getDb()
    const orgId = req.user!.organization_id
    const dup = db.prepare('SELECT id, title FROM documents WHERE organization_id = ? AND sha256_hash = ?').get(orgId, sha256) as { id: string; title: string } | undefined
    if (dup) {
      res.status(409).json({ detail: `Duplicate document detected. Already exists as '${dup.title}'.` })
      return
    }

    const safeName = sanitizeFilename(file.originalname)
    const orgDir = path.join(config.uploadDir, orgId)
    fs.mkdirSync(orgDir, { recursive: true })
    const storagePath = path.join(orgDir, `${crypto.randomUUID()}_${safeName}`)
    fs.writeFileSync(storagePath, file.buffer)

    const now = new Date().toISOString()
    const docId = crypto.randomUUID()
    const title = String(req.body?.title ?? '').trim() || safeName
    db.prepare(
      `INSERT INTO documents (
        id, organization_id, department_id, project_id, uploaded_by, title, filename,
        file_extension, mime_type, file_size_bytes, sha256_hash, storage_path, document_type,
        author, document_date, status, current_version, metadata_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'uploaded', 1, '{}', ?, ?)`
    ).run(
      docId,
      orgId,
      req.body?.department_id || null,
      req.body?.project_id || null,
      req.user!.id,
      title,
      safeName,
      ext,
      file.mimetype,
      file.buffer.length,
      sha256,
      storagePath,
      docType,
      String(req.body?.author ?? '').trim() || null,
      String(req.body?.document_date ?? '').trim() || null,
      now,
      now
    )
    db.prepare('INSERT INTO document_versions (id, document_id, organization_id, version_number, sha256_hash, storage_path, change_summary, created_by, created_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)').run(
      crypto.randomUUID(),
      docId,
      orgId,
      sha256,
      storagePath,
      'Initial upload',
      req.user!.id,
      now
    )

    await processDocument(docId, req.user!.id)
    res.status(201).json(formatDocDetail(docId, orgId))
  })

  api.get('/documents', requireAuth, (req: AuthRequest, res) => {
    const db = getDb()
    const orgId = req.user!.organization_id
    const where = ['d.organization_id = ?']
    const params: string[] = [orgId]
    if (req.query.status) {
      where.push('d.status = ?')
      params.push(String(req.query.status))
    }
    if (req.query.document_type) {
      where.push('d.document_type = ?')
      params.push(String(req.query.document_type))
    }
    if (req.query.search) {
      where.push('(d.title LIKE ? OR d.filename LIKE ?)')
      const like = `%${String(req.query.search).trim()}%`
      params.push(like, like)
    }
    const items = db
      .prepare(
        `SELECT d.*, (SELECT COUNT(*) FROM document_chunks c WHERE c.document_id = d.id) AS chunk_count
         FROM documents d WHERE ${where.join(' AND ')} ORDER BY d.created_at DESC LIMIT 100`
      )
      .all(...params)
    res.json({ items, total: items.length, limit: 100, offset: 0 })
  })

  api.get('/documents/:id', requireAuth, (req: AuthRequest, res) => {
    const detail = formatDocDetail(String(req.params.id), req.user!.organization_id)
    if (!detail) {
      res.status(404).json({ detail: 'Document not found.' })
      return
    }
    res.json(detail)
  })

  api.get('/documents/:id/chunks', requireAuth, (req: AuthRequest, res) => {
    const db = getDb()
    const docId = String(req.params.id)
    const orgId = req.user!.organization_id
    const exists = db.prepare('SELECT id FROM documents WHERE id = ? AND organization_id = ?').get(docId, orgId)
    if (!exists) {
      res.status(404).json({ detail: 'Document not found.' })
      return
    }
    const where = ['document_id = ?', 'organization_id = ?']
    const params: string[] = [docId, orgId]
    if (req.query.search) {
      where.push('(content LIKE ? OR section_title LIKE ?)')
      const like = `%${String(req.query.search).trim()}%`
      params.push(like, like)
    }
    const rows = db
      .prepare(`SELECT * FROM document_chunks WHERE ${where.join(' AND ')} ORDER BY chunk_index ASC LIMIT 200`)
      .all(...params)
      .map((r) => ({ ...(r as Record<string, unknown>), metadata_json: JSON.parse(String((r as Record<string, unknown>).metadata_json || '{}')) }))
    res.json({ document_id: docId, items: rows, total: rows.length, limit: 200, offset: 0 })
  })

  api.post('/documents/:id/reindex', requireAuth, async (req: AuthRequest, res) => {
    const docId = String(req.params.id)
    const orgId = req.user!.organization_id
    const exists = getDb().prepare('SELECT id FROM documents WHERE id = ? AND organization_id = ?').get(docId, orgId)
    if (!exists) {
      res.status(404).json({ detail: 'Document not found.' })
      return
    }
    await processDocument(docId, req.user!.id)
    res.json(formatDocDetail(docId, orgId))
  })

  api.delete('/documents/:id', requireAuth, async (req: AuthRequest, res) => {
    const db = getDb()
    const docId = String(req.params.id)
    const orgId = req.user!.organization_id
    const doc = db.prepare('SELECT storage_path FROM documents WHERE id = ? AND organization_id = ?').get(docId, orgId) as { storage_path: string } | undefined
    if (!doc) {
      res.status(404).json({ detail: 'Document not found.' })
      return
    }
    await deleteVectorsByDocument(docId, orgId)
    db.prepare('DELETE FROM documents WHERE id = ? AND organization_id = ?').run(docId, orgId)
    try {
      if (fs.existsSync(doc.storage_path)) fs.unlinkSync(doc.storage_path)
    } catch {
      // ignore
    }
    res.status(204).end()
  })

  // --- Retrieval & RAG ---
  api.post('/retrieve', requireAuth, async (req: AuthRequest, res) => {
    const { query, mode = 'hybrid', top_k = 6, document_type, department_id, project_id } = req.body ?? {}
    if (!query || String(query).trim().length < 2) {
      res.status(400).json({ detail: 'Query must be at least 2 characters.' })
      return
    }
    const result = await retrievePassages(
      String(query),
      {
        organization_id: req.user!.organization_id,
        document_type: document_type || undefined,
        department_id: department_id || undefined,
        project_id: project_id || undefined,
      },
      mode as RetrievalMode,
      Math.min(25, Math.max(1, Number(top_k)))
    )
    res.json(result)
  })

  api.post('/query', requireAuth, async (req: AuthRequest, res) => {
    const { query, mode = 'hybrid', top_k = 6, conversation_id, document_type } = req.body ?? {}
    if (!query || String(query).trim().length < 2) {
      res.status(400).json({ detail: 'Query must be at least 2 characters.' })
      return
    }
    if (!config.groqConfigured) {
      res.status(503).json({
        detail: 'GROQ_API_KEY is not configured. Add a valid key to echo/.env and restart the server.',
      })
      return
    }
    const intent = classifyIntent(String(query))
    const ret = await retrievePassages(
      String(query),
      { organization_id: req.user!.organization_id, document_type: document_type || undefined },
      mode as RetrievalMode,
      Number(top_k)
    )
    const startLlm = Date.now()
    const groq = getGroqClient()
    const completion = await groq.chat.completions.create({
      model: config.groqModel,
      messages: buildMessages(String(query), ret.items, intent),
      temperature: 0.2,
      max_tokens: 1500,
    })
    const llmMs = Date.now() - startLlm
    const answer = completion.choices[0]?.message?.content ?? ''
    const citations = extractVerifiedCitations(answer, ret.items)
    const insufficient = detectInsufficient(answer, ret.items)
    const saved = persistConversationTurn({
      organizationId: req.user!.organization_id,
      userId: req.user!.id,
      conversationId: conversation_id,
      query: String(query),
      answer,
      intent,
      mode: mode as RetrievalMode,
      insufficient,
      citations,
      modelName: completion.model ?? config.groqModel,
      latencyMs: llmMs,
      promptTokens: completion.usage?.prompt_tokens,
      completionTokens: completion.usage?.completion_tokens,
    })
    res.json({
      conversation_id: saved.conversationId,
      message_id: saved.messageId,
      answer,
      intent,
      retrieval_mode: mode,
      insufficient_evidence: insufficient,
      citations,
      retrieved_chunks: ret.items,
      model_name: completion.model ?? config.groqModel,
      provider: 'groq',
      retrieval_latency_ms: ret.latency_ms,
      embedding_latency_ms: ret.embedding_latency_ms,
      llm_latency_ms: llmMs,
      total_latency_ms: ret.latency_ms + llmMs,
      prompt_tokens: completion.usage?.prompt_tokens ?? 0,
      completion_tokens: completion.usage?.completion_tokens ?? 0,
      total_tokens: completion.usage?.total_tokens ?? 0,
    })
  })

  api.post('/query/stream', requireAuth, async (req: AuthRequest, res) => {
    const { query, mode = 'hybrid', top_k = 6, conversation_id, document_type } = req.body ?? {}
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    }

    const intent = classifyIntent(String(query ?? ''))
    const ret = await retrievePassages(
      String(query ?? ''),
      { organization_id: req.user!.organization_id, document_type: document_type || undefined },
      mode as RetrievalMode,
      Number(top_k)
    )
    send('meta', {
      conversation_id: conversation_id ?? null,
      intent,
      retrieval_mode: mode,
      retrieval_latency_ms: ret.latency_ms,
      embedding_latency_ms: ret.embedding_latency_ms,
      retrieved_chunks: ret.items.map((c, i) => ({ ...c, source_index: i + 1 })),
    })

    if (!config.groqConfigured) {
      send('error', {
        detail: 'GROQ_API_KEY is not configured. Add a valid key to echo/.env and restart the server.',
      })
      res.end()
      return
    }

    const startLlm = Date.now()
    let full = ''
    try {
      const groq = getGroqClient()
      const stream = await groq.chat.completions.create({
        model: config.groqModel,
        messages: buildMessages(String(query), ret.items, intent),
        temperature: 0.2,
        max_tokens: 1500,
        stream: true,
      })
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content
        if (delta) {
          full += delta
          send('token', { text: delta })
        }
      }
      const llmMs = Date.now() - startLlm
      const citations = extractVerifiedCitations(full, ret.items)
      const insufficient = detectInsufficient(full, ret.items)
      const saved = persistConversationTurn({
        organizationId: req.user!.organization_id,
        userId: req.user!.id,
        conversationId: conversation_id,
        query: String(query),
        answer: full,
        intent,
        mode: mode as RetrievalMode,
        insufficient,
        citations,
        modelName: config.groqModel,
        latencyMs: llmMs,
      })
      send('citations', { items: citations })
      send('done', { conversation_id: saved.conversationId, message_id: saved.messageId, insufficient_evidence: insufficient, llm_latency_ms: llmMs })
    } catch (err) {
      send('error', { detail: err instanceof Error ? err.message : 'Streaming failed' })
    } finally {
      res.end()
    }
  })

  // --- Conversations ---
  api.get('/conversations', requireAuth, (req: AuthRequest, res) => {
    const rows = getDb()
      .prepare('SELECT * FROM conversations WHERE organization_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 50')
      .all(req.user!.organization_id, req.user!.id)
    res.json(rows)
  })

  api.get('/conversations/:id', requireAuth, (req: AuthRequest, res) => {
    const db = getDb()
    const conv = db
      .prepare('SELECT * FROM conversations WHERE id = ? AND organization_id = ? AND user_id = ?')
      .get(String(req.params.id), req.user!.organization_id, req.user!.id) as Record<string, unknown> | undefined
    if (!conv) {
      res.status(404).json({ detail: 'Conversation not found.' })
      return
    }
    const msgs = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC').all(String(conv.id)) as Array<Record<string, unknown>>
    const messages = msgs.map((m) => ({
      ...m,
      insufficient_evidence: Boolean(m.insufficient_evidence),
      citations: db.prepare('SELECT * FROM citations WHERE message_id = ?').all(String(m.id)),
    }))
    res.json({ ...conv, messages })
  })

  api.delete('/conversations/:id', requireAuth, (req: AuthRequest, res) => {
    const db = getDb()
    const result = db
      .prepare('DELETE FROM conversations WHERE id = ? AND organization_id = ? AND user_id = ?')
      .run(String(req.params.id), req.user!.organization_id, req.user!.id)
    if (result.changes === 0) {
      res.status(404).json({ detail: 'Conversation not found.' })
      return
    }
    res.status(204).end()
  })

  // --- Proactive Discovery (Phase 5) ---
  api.post('/discoveries/analyze/:documentId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const items = await analyzeDocumentDiscoveries(
        req.user!.organization_id,
        String(req.params.documentId)
      )
      res.json({ document_id: String(req.params.documentId), count: items.length, items })
    } catch (err) {
      res.status(404).json({ detail: err instanceof Error ? err.message : 'Discovery analysis failed.' })
    }
  })

  api.get('/discoveries', requireAuth, (req: AuthRequest, res) => {
    const items = listDiscoveries(req.user!.organization_id, {
      source_document_id: req.query.document_id ? String(req.query.document_id) : undefined,
      category: req.query.category ? String(req.query.category) : undefined,
    })
    res.json({ count: items.length, items })
  })

  api.delete('/discoveries/:id', requireAuth, (req: AuthRequest, res) => {
    const result = getDb()
      .prepare('DELETE FROM proactive_discoveries WHERE id = ? AND organization_id = ?')
      .run(String(req.params.id), req.user!.organization_id)
    if (result.changes === 0) {
      res.status(404).json({ detail: 'Discovery not found.' })
      return
    }
    res.status(204).end()
  })

  // --- Knowledge Graph (Phase 6) ---
  api.post('/graph/extract/:documentId', requireAuth, (req: AuthRequest, res) => {
    try {
      const result = extractGraphForDocument(req.user!.organization_id, String(req.params.documentId))
      res.json(result)
    } catch (err) {
      res.status(404).json({ detail: err instanceof Error ? err.message : 'Graph extraction failed.' })
    }
  })

  api.post('/graph/extract-all', requireAuth, (req: AuthRequest, res) => {
    res.json(extractGraphForAllDocuments(req.user!.organization_id))
  })

  api.get('/graph', requireAuth, (req: AuthRequest, res) => {
    res.json(
      getGraphData(req.user!.organization_id, {
        entity_type: req.query.entity_type ? String(req.query.entity_type) : undefined,
        relationship_type: req.query.relationship_type ? String(req.query.relationship_type) : undefined,
      })
    )
  })

  api.patch('/graph/relationships/:id', requireAuth, (req: AuthRequest, res) => {
    const statusVal = String(req.body?.verification_status ?? '')
    if (!['unverified', 'verified', 'rejected'].includes(statusVal)) {
      res.status(400).json({ detail: 'verification_status must be unverified, verified, or rejected.' })
      return
    }
    const ok = updateRelationshipStatus(
      req.user!.organization_id,
      String(req.params.id),
      statusVal as 'unverified' | 'verified' | 'rejected'
    )
    if (!ok) {
      res.status(404).json({ detail: 'Relationship not found.' })
      return
    }
    res.json({ id: String(req.params.id), verification_status: statusVal })
  })

  // --- Timeline & Contradictions (Phase 7) ---
  api.post('/timeline/extract-all', requireAuth, (req: AuthRequest, res) => {
    res.json(extractTimelineAll(req.user!.organization_id))
  })

  api.get('/timeline', requireAuth, (req: AuthRequest, res) => {
    const items = listTimeline(
      req.user!.organization_id,
      req.query.event_type ? String(req.query.event_type) : undefined
    )
    res.json({ count: items.length, items })
  })

  api.post('/contradictions/scan', requireAuth, (req: AuthRequest, res) => {
    res.json(scanContradictions(req.user!.organization_id))
  })

  api.get('/contradictions', requireAuth, (req: AuthRequest, res) => {
    const items = listContradictions(
      req.user!.organization_id,
      req.query.status ? String(req.query.status) : undefined
    )
    res.json({ count: items.length, items })
  })

  api.patch('/contradictions/:id', requireAuth, (req: AuthRequest, res) => {
    const statusVal = String(req.body?.resolution_status ?? '')
    if (!isValidResolutionStatus(statusVal)) {
      res.status(400).json({ detail: 'Invalid resolution_status.' })
      return
    }
    const ok = updateContradictionStatus(
      req.user!.organization_id,
      String(req.params.id),
      statusVal
    )
    if (!ok) {
      res.status(404).json({ detail: 'Contradiction not found.' })
      return
    }
    res.json({ id: String(req.params.id), resolution_status: statusVal })
  })

  // --- Phase 8: Knowledge Gaps, Evidence, Recurring Mistakes & What-if ---
  api.post('/gaps/scan', requireAuth, (req: AuthRequest, res) => {
    res.json(scanKnowledgeGaps(req.user!.organization_id))
  })

  api.get('/gaps', requireAuth, (req: AuthRequest, res) => {
    const items = listKnowledgeGaps(
      req.user!.organization_id,
      req.query.status ? String(req.query.status) : undefined
    )
    res.json({ count: items.length, items })
  })

  api.patch('/gaps/:id', requireAuth, (req: AuthRequest, res) => {
    const statusVal = String(req.body?.status ?? '')
    if (!['open', 'acknowledged', 'resolved', 'dismissed'].includes(statusVal)) {
      res.status(400).json({ detail: 'Invalid gap status.' })
      return
    }
    const ok = updateGapStatus(
      req.user!.organization_id,
      String(req.params.id),
      statusVal as 'open' | 'acknowledged' | 'resolved' | 'dismissed'
    )
    if (!ok) {
      res.status(404).json({ detail: 'Knowledge gap not found.' })
      return
    }
    res.json({ id: String(req.params.id), status: statusVal })
  })

  api.get('/evidence', requireAuth, (req: AuthRequest, res) => {
    const items = listEvidenceAudit(req.user!.organization_id)
    res.json({ count: items.length, items })
  })

  api.get('/mistakes/recurring', requireAuth, (req: AuthRequest, res) => {
    res.json(analyzeRecurringMistakes(req.user!.organization_id))
  })

  api.post('/what-if', requireAuth, async (req: AuthRequest, res) => {
    const scenario = String(req.body?.scenario ?? '').trim()
    if (scenario.length < 5) {
      res.status(400).json({ detail: 'Scenario must be at least 5 characters.' })
      return
    }
    res.json(await runWhatIfExploration(req.user!.organization_id, scenario))
  })

  // --- Phase 9: Evaluation & Analytics ---
  api.post('/evaluation/run', requireAuth, async (req: AuthRequest, res) => {
    const topK = Number(req.body?.top_k ?? 3)
    const runName = req.body?.run_name ? String(req.body.run_name) : undefined
    const modes = Array.isArray(req.body?.modes)
      ? (req.body.modes as RetrievalMode[])
      : undefined
    const result = await runEvaluationBenchmark(req.user!.organization_id, {
      modes,
      topK,
      runName,
    })
    res.json(result)
  })

  api.get('/evaluation/runs', requireAuth, (req: AuthRequest, res) => {
    const items = listEvaluationRuns(req.user!.organization_id)
    res.json({ count: items.length, items })
  })

  api.get('/analytics/usage', requireAuth, (req: AuthRequest, res) => {
    res.json(getAnalyticsUsage(req.user!.organization_id))
  })

  // --- Settings (persisted per organization, non-secret) ---
  api.get('/settings', requireAuth, (req: AuthRequest, res) => {
    const db = getDb()
    const org = db
      .prepare('SELECT name, slug, settings_json FROM organizations WHERE id = ?')
      .get(req.user!.organization_id) as { name: string; slug: string; settings_json: string } | undefined
    const saved = org?.settings_json ? (JSON.parse(org.settings_json) as Record<string, unknown>) : {}
    res.json({
      organization_name: org?.name ?? '',
      organization_slug: org?.slug ?? '',
      default_retrieval_mode: saved.default_retrieval_mode ?? 'hybrid',
      default_top_k: Number(saved.default_top_k ?? 6),
      chunk_size: Number(saved.chunk_size ?? config.chunkSize),
      chunk_overlap: Number(saved.chunk_overlap ?? config.chunkOverlap),
      reranker_enabled: Boolean(saved.reranker_enabled ?? config.rerankerEnabled),
      llm_provider: 'groq',
      llm_model: config.groqModel,
      llm_configured: config.groqConfigured,
      embedding_model: config.embeddingModel,
      reranker_model: config.rerankerModel,
      qdrant_mode: config.qdrantMode,
    })
  })

  api.patch('/settings', requireAuth, (req: AuthRequest, res) => {
    const db = getDb()
    const org = db
      .prepare('SELECT settings_json FROM organizations WHERE id = ?')
      .get(req.user!.organization_id) as { settings_json: string } | undefined
    const current = org?.settings_json ? (JSON.parse(org.settings_json) as Record<string, unknown>) : {}

    const allowedModes = new Set(['hybrid', 'dense', 'bm25', 'hybrid_rerank'])
    const mode = req.body?.default_retrieval_mode ? String(req.body.default_retrieval_mode) : String(current.default_retrieval_mode ?? 'hybrid')
    if (!allowedModes.has(mode)) {
      res.status(400).json({ detail: 'Invalid default_retrieval_mode.' })
      return
    }
    const topK = Math.min(20, Math.max(1, Number(req.body?.default_top_k ?? current.default_top_k ?? 6)))
    const chunkSize = Math.min(2000, Math.max(300, Number(req.body?.chunk_size ?? current.chunk_size ?? config.chunkSize)))
    const chunkOverlap = Math.min(Math.floor(chunkSize / 2), Math.max(0, Number(req.body?.chunk_overlap ?? current.chunk_overlap ?? config.chunkOverlap)))
    const rerankerEnabled =
      typeof req.body?.reranker_enabled === 'boolean'
        ? req.body.reranker_enabled
        : Boolean(current.reranker_enabled ?? config.rerankerEnabled)

    const nextSettings = {
      ...current,
      default_retrieval_mode: mode,
      default_top_k: topK,
      chunk_size: chunkSize,
      chunk_overlap: chunkOverlap,
      reranker_enabled: rerankerEnabled,
    }
    db.prepare('UPDATE organizations SET settings_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(nextSettings),
      new Date().toISOString(),
      req.user!.organization_id
    )
    res.json({
      ...nextSettings,
      llm_provider: 'groq',
      llm_model: config.groqModel,
      llm_configured: config.groqConfigured,
      embedding_model: config.embeddingModel,
      reranker_model: config.rerankerModel,
      qdrant_mode: config.qdrantMode,
    })
  })

  app.use(config.apiPrefix, api)
  app.get('/', (_req, res) => {
    res.json({ service: config.appName, runtime: 'node.js/typescript', health: `${config.apiPrefix}/health` })
  })
  return app
}

// Start server when run directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
if (isMain) {
  getDb()
  const app = createApp()
  app.listen(config.port, () => {
    console.log(JSON.stringify({ event: 'server.started', runtime: 'node.js/typescript', port: config.port, api: config.apiPrefix }))
  })
}

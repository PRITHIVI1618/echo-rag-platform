import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import mammoth from 'mammoth'
import { config } from './config.js'
import { getDb } from './db.js'
import { getEmbeddingProvider } from './embeddingClient.js'
import { deleteVectorsByDocument, upsertVectors } from './vectorStore.js'

export const ALLOWED_EXTENSIONS = new Set(['.pdf', '.docx', '.txt', '.md'])
export const ALLOWED_DOC_TYPES = new Set([
  'report',
  'post_mortem',
  'incident',
  'decision_record',
  'proposal',
  'policy',
  'meeting_minutes',
  'research',
  'other',
])

export interface ExtractedSection {
  text: string
  pageNumber: number | null
  sectionTitle: string | null
  headingPath: string | null
  isTable: boolean
}

export interface ExtractedDocument {
  title: string | null
  author: string | null
  documentDate: string | null
  pageCount: number | null
  sections: ExtractedSection[]
  extractor: string
}

export interface ChunkPayload {
  chunkIndex: number
  content: string
  contentHash: string
  tokenCount: number
  pageNumber: number | null
  sectionTitle: string | null
  headingPath: string | null
  sourceLocation: string
  isTable: boolean
}

export function sanitizeFilename(name: string): string {
  const base = path.basename(name)
  return base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+|[._]+$/g, '') || 'document'
}

export function validateUpload(filename: string, buffer: Buffer): { ext: string; sha256: string } {
  const ext = path.extname(filename).toLowerCase()
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported file type '${ext || 'none'}'. Allowed: .docx, .md, .pdf, .txt.`)
  }
  if (!buffer.length) {
    throw new Error('Uploaded file is empty.')
  }
  const maxBytes = config.maxUploadSizeMb * 1024 * 1024
  if (buffer.length > maxBytes) {
    throw new Error(`File exceeds maximum allowed size of ${config.maxUploadSizeMb} MB.`)
  }
  if (ext === '.pdf' && !buffer.subarray(0, 10).toString('ascii').trimStart().startsWith('%PDF')) {
    throw new Error('File extension is .pdf but content is not a valid PDF.')
  }
  if (ext === '.docx' && buffer.subarray(0, 2).toString('ascii') !== 'PK') {
    throw new Error('File extension is .docx but content is not a valid DOCX archive.')
  }
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex')
  return { ext, sha256 }
}

function detectFirstDate(text: string): string | null {
  const m = text.slice(0, 2000).match(/\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/)
  return m ? m[1] : null
}

function extractMarkdownOrText(filePath: string, isMarkdown: boolean): ExtractedDocument {
  const raw = fs.readFileSync(filePath, 'utf-8')
  const lines = raw.split(/\r?\n/)
  const sections: ExtractedSection[] = []
  let headingStack: string[] = []
  let buffer: string[] = []
  let tableBuffer: string[] = []
  let title: string | null = null

  const curTitle = () => (headingStack.length ? headingStack[headingStack.length - 1] : null)
  const curPath = () => (headingStack.length ? headingStack.join(' > ') : null)

  const flushText = () => {
    const joined = buffer.join('\n').trim()
    if (joined) {
      sections.push({ text: joined, pageNumber: 1, sectionTitle: curTitle(), headingPath: curPath(), isTable: false })
    }
    buffer = []
  }
  const flushTable = () => {
    const joined = tableBuffer.join('\n').trim()
    if (joined) {
      sections.push({ text: joined, pageNumber: 1, sectionTitle: curTitle(), headingPath: curPath(), isTable: true })
    }
    tableBuffer = []
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (isMarkdown) {
      const hm = trimmed.match(/^(#{1,6})\s+(.+?)\s*$/)
      if (hm) {
        flushTable()
        flushText()
        const level = hm[1].length
        const headingText = hm[2].trim()
        headingStack = headingStack.slice(0, level - 1)
        headingStack.push(headingText)
        if (!title && level === 1) title = headingText
        continue
      }
      if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.slice(1, -1).includes('|')) {
        flushText()
        tableBuffer.push(trimmed)
        continue
      }
      if (tableBuffer.length) flushTable()
    }
    buffer.push(line)
  }
  flushTable()
  flushText()

  if (!title) {
    title = path.basename(filePath, path.extname(filePath)).replace(/[_-]+/g, ' ').trim()
  }

  return {
    title,
    author: null,
    documentDate: detectFirstDate(raw),
    pageCount: 1,
    sections,
    extractor: isMarkdown ? 'markdown-js' : 'text-js',
  }
}

export async function extractDocument(filePath: string, ext: string): Promise<ExtractedDocument> {
  if (ext === '.md') return extractMarkdownOrText(filePath, true)
  if (ext === '.txt') return extractMarkdownOrText(filePath, false)
  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ path: filePath })
    const text = result.value.trim()
    return {
      title: path.basename(filePath, ext).replace(/[_-]+/g, ' ').trim(),
      author: null,
      documentDate: detectFirstDate(text),
      pageCount: null,
      sections: text ? [{ text, pageNumber: null, sectionTitle: null, headingPath: null, isTable: false }] : [],
      extractor: 'mammoth-js',
    }
  }
  if (ext === '.pdf') {
    const pdfParseMod = await import('pdf-parse')
    const pdfParse = pdfParseMod.default ?? (pdfParseMod as unknown as (b: Buffer) => Promise<{ text: string; numpages: number; info?: { Title?: string; Author?: string } }>)
    const data = await pdfParse(fs.readFileSync(filePath))
    const text = (data.text ?? '').trim()
    return {
      title: data.info?.Title?.trim() || path.basename(filePath, ext).replace(/[_-]+/g, ' ').trim(),
      author: data.info?.Author?.trim() || null,
      documentDate: detectFirstDate(text),
      pageCount: data.numpages ?? null,
      sections: text ? [{ text, pageNumber: 1, sectionTitle: null, headingPath: null, isTable: false }] : [],
      extractor: 'pdf-parse-js',
    }
  }
  throw new Error(`Unsupported extension: ${ext}`)
}

function splitLongText(text: string, maxChars: number, overlapChars: number): string[] {
  const cleaned = text.trim()
  if (cleaned.length <= maxChars) return cleaned ? [cleaned] : []
  const paras = cleaned.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  const units: string[] = []
  for (const p of paras) {
    if (p.length <= maxChars) {
      units.push(p)
    } else {
      const sents = p.split(/(?<=[.!?])\s+/)
      for (const s of sents) {
        if (s.trim()) units.push(s.trim())
      }
    }
  }
  const out: string[] = []
  let cur = ''
  for (const u of units) {
    if (!cur) cur = u
    else if (cur.length + u.length + 2 <= maxChars) cur = `${cur}\n\n${u}`
    else {
      out.push(cur)
      const tail = overlapChars > 0 ? cur.slice(-overlapChars).trimStart() : ''
      cur = tail ? `${tail}\n\n${u}` : u
    }
  }
  if (cur) out.push(cur)
  return out
}

export function chunkDocument(extracted: ExtractedDocument, maxChars = config.chunkSize, overlap = config.chunkOverlap): ChunkPayload[] {
  const chunks: ChunkPayload[] = []
  let idx = 0
  for (const sec of extracted.sections) {
    const header = sec.headingPath ? `[Section: ${sec.headingPath}]\n` : ''
    const pieces = splitLongText(
      sec.text,
      sec.isTable ? maxChars : Math.max(150, maxChars - header.length),
      sec.isTable ? 0 : overlap
    )
    for (const piece of pieces) {
      const content = header ? `${header}${piece}` : piece
      const words = content.split(/\s+/).filter(Boolean).length
      const locParts = [
        sec.pageNumber ? `p.${sec.pageNumber}` : null,
        sec.sectionTitle ? sec.sectionTitle.slice(0, 80) : null,
        `chunk:${idx}`,
      ].filter(Boolean)
      chunks.push({
        chunkIndex: idx,
        content,
        contentHash: crypto.createHash('sha256').update(content).digest('hex'),
        tokenCount: Math.max(1, Math.round(words * 1.3)),
        pageNumber: sec.pageNumber,
        sectionTitle: sec.sectionTitle,
        headingPath: sec.headingPath,
        sourceLocation: locParts.join(' | '),
        isTable: sec.isTable,
      })
      idx++
    }
  }
  return chunks
}

export async function processDocument(documentId: string, actorUserId?: string): Promise<Record<string, unknown>> {
  const db = getDb()
  const now = () => new Date().toISOString()
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId) as Record<string, unknown> | undefined
  if (!doc) throw new Error('Document not found')

  try {
    db.prepare('UPDATE documents SET status = ?, error_message = NULL, updated_at = ? WHERE id = ?').run('processing', now(), documentId)
    const filePath = String(doc.storage_path)
    const extracted = await extractDocument(filePath, String(doc.file_extension))
    if (!extracted.sections.length) {
      throw new Error('No readable text could be extracted from this document.')
    }

    const title = (!doc.title || doc.title === doc.filename) && extracted.title ? extracted.title : String(doc.title)
    const author = (doc.author as string | null) ?? extracted.author
    const docDate = (doc.document_date as string | null) ?? extracted.documentDate
    const existingMeta = JSON.parse(String(doc.metadata_json || '{}'))
    const mergedMeta = { ...existingMeta, extractor: extracted.extractor }

    db.prepare('UPDATE documents SET title = ?, author = ?, document_date = ?, page_count = ?, status = ?, metadata_json = ?, updated_at = ? WHERE id = ?').run(
      title,
      author,
      docDate,
      extracted.pageCount,
      'extracted',
      JSON.stringify(mergedMeta),
      now(),
      documentId
    )

    const chunks = chunkDocument(extracted)
    if (!chunks.length) throw new Error('Chunking produced zero chunks.')

    db.prepare('UPDATE documents SET status = ?, updated_at = ? WHERE id = ?').run('embedding', now(), documentId)

    const embedder = getEmbeddingProvider()
    const embResp = await embedder.embedTexts(chunks.map((c) => c.content), false)

    await deleteVectorsByDocument(documentId, String(doc.organization_id))
    db.prepare('DELETE FROM document_chunks WHERE document_id = ? AND organization_id = ?').run(documentId, String(doc.organization_id))

    const insertChunk = db.prepare(`
      INSERT INTO document_chunks (
        id, document_id, organization_id, version_number, chunk_index, content, content_hash,
        token_count, page_number, section_title, heading_path, source_location,
        embedding_model, vector_dimension, vector_point_id, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    const vectorPoints = chunks.map((cp, i) => {
      const chunkId = crypto.randomUUID()
      const pointId = crypto.randomUUID()
      insertChunk.run(
        chunkId,
        documentId,
        String(doc.organization_id),
        Number(doc.current_version ?? 1),
        cp.chunkIndex,
        cp.content,
        cp.contentHash,
        cp.tokenCount,
        cp.pageNumber,
        cp.sectionTitle,
        cp.headingPath,
        cp.sourceLocation,
        embResp.model,
        embResp.dimension,
        pointId,
        JSON.stringify({ is_table: cp.isTable }),
        now()
      )
      return {
        id: pointId,
        vector: embResp.vectors[i],
        payload: {
          organization_id: String(doc.organization_id),
          document_id: documentId,
          chunk_id: chunkId,
          department_id: String(doc.department_id ?? ''),
          project_id: String(doc.project_id ?? ''),
          document_type: String(doc.document_type ?? 'other'),
          document_title: title,
          document_date: docDate ?? '',
          page_number: cp.pageNumber,
          section_title: cp.sectionTitle ?? '',
          heading_path: cp.headingPath ?? '',
          chunk_index: cp.chunkIndex,
          embedding_model: embResp.model,
          content: cp.content,
        },
      }
    })

    await upsertVectors(vectorPoints, embResp.dimension)

    db.prepare('UPDATE documents SET status = ?, error_message = NULL, metadata_json = ?, updated_at = ? WHERE id = ?').run(
      'indexed',
      JSON.stringify({ ...mergedMeta, chunk_count: chunks.length, embedding_model: embResp.model, vector_dimension: embResp.dimension }),
      now(),
      documentId
    )
    db.prepare('INSERT INTO audit_logs (id, organization_id, user_id, action, resource_type, resource_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      crypto.randomUUID(),
      String(doc.organization_id),
      actorUserId ?? null,
      'document.indexed',
      'document',
      documentId,
      JSON.stringify({ chunks: chunks.length, embedding_model: embResp.model }),
      now()
    )
    return db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId) as Record<string, unknown>
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    db.prepare('UPDATE documents SET status = ?, error_message = ?, updated_at = ? WHERE id = ?').run(
      'failed',
      msg.slice(0, 1000),
      now(),
      documentId
    )
    return db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId) as Record<string, unknown>
  }
}

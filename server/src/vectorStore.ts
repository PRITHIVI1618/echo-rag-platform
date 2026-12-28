import fs from 'node:fs'
import path from 'node:path'
import { QdrantClient } from '@qdrant/js-client-rest'
import { config } from './config.js'

export interface VectorPoint {
  id: string
  vector: number[]
  payload: Record<string, unknown>
}

export interface VectorSearchResult {
  id: string
  score: number
  payload: Record<string, unknown>
}

export interface VectorFilter {
  organization_id: string
  document_type?: string
  department_id?: string
  project_id?: string
}

interface LocalStoreFile {
  dimension: number | null
  points: VectorPoint[]
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0
  let normA = 0
  let normB = 0
  const len = Math.min(a.length, b.length)
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom > 0 ? dot / denom : 0
}

class LocalVectorStore {
  private read(): LocalStoreFile {
    try {
      if (fs.existsSync(config.localVectorPath)) {
        return JSON.parse(fs.readFileSync(config.localVectorPath, 'utf-8')) as LocalStoreFile
      }
    } catch {
      // ignore corrupted file
    }
    return { dimension: null, points: [] }
  }

  private write(store: LocalStoreFile): void {
    fs.mkdirSync(path.dirname(config.localVectorPath), { recursive: true })
    fs.writeFileSync(config.localVectorPath, JSON.stringify(store), 'utf-8')
  }

  upsert(points: VectorPoint[], dimension: number): void {
    const store = this.read()
    if (store.dimension !== null && store.dimension !== dimension) {
      throw new Error(
        `Incompatible embedding dimension: store expects ${store.dimension}, got ${dimension}.`
      )
    }
    store.dimension = dimension
    const incomingIds = new Set(points.map((p) => p.id))
    store.points = store.points.filter((p) => !incomingIds.has(p.id))
    store.points.push(...points)
    this.write(store)
  }

  deleteByDocument(documentId: string, organizationId: string): void {
    const store = this.read()
    store.points = store.points.filter(
      (p) =>
        !(
          p.payload.document_id === documentId &&
          p.payload.organization_id === organizationId
        )
    )
    this.write(store)
  }

  search(queryVector: number[], filter: VectorFilter, topK: number): VectorSearchResult[] {
    const store = this.read()
    const filtered = store.points.filter((p) => {
      if (p.payload.organization_id !== filter.organization_id) return false
      if (filter.document_type && p.payload.document_type !== filter.document_type) return false
      if (filter.department_id && p.payload.department_id !== filter.department_id) return false
      if (filter.project_id && p.payload.project_id !== filter.project_id) return false
      return true
    })
    return filtered
      .map((p) => ({
        id: p.id,
        score: cosineSimilarity(queryVector, p.vector),
        payload: p.payload,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
  }

  health(): { status: string; mode: string; collection: string; points_count: number; vector_size?: number } {
    const store = this.read()
    return {
      status: 'ok',
      mode: 'local-json',
      collection: config.qdrantCollection,
      points_count: store.points.length,
      vector_size: store.dimension ?? undefined,
    }
  }
}

const localStore = new LocalVectorStore()
let qdrantClient: QdrantClient | null = null

function getQdrantClient(): QdrantClient {
  if (!qdrantClient) {
    qdrantClient = new QdrantClient({
      url: config.qdrantUrl,
      apiKey: config.qdrantApiKey || undefined,
    })
  }
  return qdrantClient
}

async function ensureQdrantCollection(dimension: number): Promise<void> {
  const client = getQdrantClient()
  const exists = await client.collectionExists(config.qdrantCollection)
  if (!exists.exists) {
    await client.createCollection(config.qdrantCollection, {
      vectors: { size: dimension, distance: 'Cosine' },
    })
    return
  }
  const info = await client.getCollection(config.qdrantCollection)
  const existing = (info.config.params.vectors as { size?: number })?.size
  if (existing && existing !== dimension) {
    throw new Error(
      `Incompatible embedding dimension for Qdrant '${config.qdrantCollection}': expected ${existing}, got ${dimension}.`
    )
  }
}

export async function upsertVectors(points: VectorPoint[], dimension: number): Promise<void> {
  if (config.qdrantMode === 'server') {
    await ensureQdrantCollection(dimension)
    const client = getQdrantClient()
    await client.upsert(config.qdrantCollection, { points })
    return
  }
  localStore.upsert(points, dimension)
}

export async function deleteVectorsByDocument(documentId: string, organizationId: string): Promise<void> {
  if (config.qdrantMode === 'server') {
    const client = getQdrantClient()
    await client.delete(config.qdrantCollection, {
      filter: {
        must: [
          { key: 'document_id', match: { value: documentId } },
          { key: 'organization_id', match: { value: organizationId } },
        ],
      },
    })
    return
  }
  localStore.deleteByDocument(documentId, organizationId)
}

export async function searchVectors(
  queryVector: number[],
  filter: VectorFilter,
  topK: number
): Promise<VectorSearchResult[]> {
  if (config.qdrantMode === 'server') {
    const client = getQdrantClient()
    const must: Array<{ key: string; match: { value: string } }> = [
      { key: 'organization_id', match: { value: filter.organization_id } },
    ]
    if (filter.document_type) must.push({ key: 'document_type', match: { value: filter.document_type } })
    if (filter.department_id) must.push({ key: 'department_id', match: { value: filter.department_id } })
    if (filter.project_id) must.push({ key: 'project_id', match: { value: filter.project_id } })
    const res = await client.query(config.qdrantCollection, {
      query: queryVector,
      filter: { must },
      limit: topK,
      with_payload: true,
    })
    return (res.points ?? []).map((p) => ({
      id: String(p.id),
      score: p.score,
      payload: (p.payload ?? {}) as Record<string, unknown>,
    }))
  }
  return localStore.search(queryVector, filter, topK)
}

export async function checkVectorHealth(): Promise<Record<string, unknown>> {
  if (config.qdrantMode === 'server') {
    try {
      const client = getQdrantClient()
      const cols = await client.getCollections()
      return {
        status: 'ok',
        mode: 'server',
        collection: config.qdrantCollection,
        collections_count: cols.collections.length,
        collection_exists: cols.collections.some((c) => c.name === config.qdrantCollection),
      }
    } catch (err) {
      return {
        status: 'error',
        mode: 'server',
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }
  return localStore.health()
}

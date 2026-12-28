import { config } from './config.js'

export interface EmbeddingResponse {
  model: string
  dimension: number
  vectors: number[][]
  latencyMs: number
}

export interface EmbeddingProvider {
  readonly modelName: string
  embedTexts(texts: string[], isQuery?: boolean): Promise<EmbeddingResponse>
  rerank(query: string, passages: string[]): Promise<{ enabled: boolean; scores: number[] }>
  health(): Promise<{ status: string; model: string; loaded?: boolean; error?: string }>
}

/**
 * Default embedding provider calling the minimal Python ML sidecar
 * (`echo/ml-sidecar/main.py`) which hosts local Sentence Transformers weights.
 */
class SidecarEmbeddingProvider implements EmbeddingProvider {
  get modelName(): string {
    return config.embeddingModel
  }

  async embedTexts(texts: string[], isQuery = false): Promise<EmbeddingResponse> {
    const res = await fetch(`${config.mlSidecarUrl}/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts, is_query: isQuery }),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`ML sidecar /embed failed (${res.status}): ${body || 'sidecar unavailable'}`)
    }
    const data = (await res.json()) as {
      model: string
      dimension: number
      vectors: number[][]
      latency_ms: number
    }
    return {
      model: data.model,
      dimension: data.dimension,
      vectors: data.vectors,
      latencyMs: data.latency_ms,
    }
  }

  async rerank(query: string, passages: string[]): Promise<{ enabled: boolean; scores: number[] }> {
    if (!config.rerankerEnabled || passages.length === 0) {
      return { enabled: false, scores: passages.map(() => 0) }
    }
    const res = await fetch(`${config.mlSidecarUrl}/rerank`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, passages }),
    })
    if (!res.ok) {
      throw new Error(`ML sidecar /rerank failed (${res.status})`)
    }
    return (await res.json()) as { enabled: boolean; scores: number[] }
  }

  async health(): Promise<{ status: string; model: string; loaded?: boolean; error?: string }> {
    try {
      const res = await fetch(`${config.mlSidecarUrl}/health`, {
        signal: AbortSignal.timeout(2500),
      })
      if (!res.ok) {
        return { status: 'error', model: this.modelName, error: `HTTP ${res.status}` }
      }
      const data = (await res.json()) as { embedding_model: string; embedding_loaded: boolean }
      return { status: 'ok', model: data.embedding_model, loaded: data.embedding_loaded }
    } catch (err) {
      return {
        status: 'offline',
        model: this.modelName,
        error: err instanceof Error ? err.message : 'ML sidecar not reachable',
      }
    }
  }
}

let activeProvider: EmbeddingProvider = new SidecarEmbeddingProvider()

export function getEmbeddingProvider(): EmbeddingProvider {
  return activeProvider
}

export function setEmbeddingProvider(provider: EmbeddingProvider): void {
  activeProvider = provider
}

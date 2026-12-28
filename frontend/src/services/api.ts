import type {
  ContradictionItem,
  ConversationDetail,
  ConversationSummary,
  DashboardMetrics,
  Department,
  DiscoveryItem,
  GraphResponse,
  TimelineEventItem,
  DocumentChunksListResponse,
  DocumentDetail,
  DocumentListResponse,
  HealthResponse,
  Project,
  RetrievalMode,
  TokenResponse,
  UserProfile,
} from '../types/api'

const API_BASE = '/api/v1'
const TOKEN_KEY = 'echo_access_token'

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token)
  } else {
    localStorage.removeItem(TOKEN_KEY)
  }
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken()
  const headers = new Headers(options.headers)
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers })
  if (!res.ok) {
    let message = `Request failed (${res.status})`
    try {
      const err = await res.json()
      if (typeof err.detail === 'string') message = err.detail
    } catch {
      // ignore JSON parse failure
    }
    throw new Error(message)
  }
  return res.json() as Promise<T>
}

export const api = {
  health: () => apiFetch<HealthResponse>('/health'),
  register: (payload: {
    organization_name: string
    full_name: string
    email: string
    password: string
  }) =>
    apiFetch<TokenResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { email: string; password: string }) =>
    apiFetch<TokenResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  me: () => apiFetch<UserProfile>('/auth/me'),
  dashboardMetrics: () => apiFetch<DashboardMetrics>('/dashboard/metrics'),
  listDepartments: () => apiFetch<Department[]>('/departments'),
  createDepartment: (payload: { name: string; code?: string; description?: string }) =>
    apiFetch<Department>('/departments', { method: 'POST', body: JSON.stringify(payload) }),
  listProjects: () => apiFetch<Project[]>('/projects'),
  createProject: (payload: { name: string; code?: string; department_id?: string; description?: string }) =>
    apiFetch<Project>('/projects', { method: 'POST', body: JSON.stringify(payload) }),
  listDocuments: (params: { status?: string; document_type?: string; search?: string } = {}) => {
    const qs = new URLSearchParams()
    if (params.status) qs.set('status', params.status)
    if (params.document_type) qs.set('document_type', params.document_type)
    if (params.search) qs.set('search', params.search)
    const query = qs.toString()
    return apiFetch<DocumentListResponse>(`/documents${query ? `?${query}` : ''}`)
  },
  getDocument: (id: string) => apiFetch<DocumentDetail>(`/documents/${id}`),
  getDocumentChunks: (id: string, search?: string) => {
    const qs = new URLSearchParams()
    if (search) qs.set('search', search)
    const query = qs.toString()
    return apiFetch<DocumentChunksListResponse>(`/documents/${id}/chunks${query ? `?${query}` : ''}`)
  },
  uploadDocument: (formData: FormData) =>
    apiFetch<DocumentDetail>('/documents/upload', { method: 'POST', body: formData }),
  reindexDocument: (id: string) => apiFetch<DocumentDetail>(`/documents/${id}/reindex`, { method: 'POST' }),
  listConversations: () => apiFetch<ConversationSummary[]>('/conversations'),
  getConversation: (id: string) => apiFetch<ConversationDetail>(`/conversations/${id}`),
  deleteConversation: async (id: string) => {
    const token = getStoredToken()
    const headers = new Headers()
    if (token) headers.set('Authorization', `Bearer ${token}`)
    const res = await fetch(`${API_BASE}/conversations/${id}`, { method: 'DELETE', headers })
    if (!res.ok) throw new Error(`Failed to delete conversation (${res.status})`)
  },
  streamQuery: async (
    payload: {
      query: string
      mode: RetrievalMode
      top_k?: number
      conversation_id?: string | null
      document_type?: string | null
    },
    handlers: {
      onMeta?: (data: Record<string, unknown>) => void
      onToken?: (text: string) => void
      onCitations?: (items: Array<Record<string, unknown>>) => void
      onDone?: (data: Record<string, unknown>) => void
      onError?: (detail: string) => void
    }
  ) => {
    const token = getStoredToken()
    const headers = new Headers({ 'Content-Type': 'application/json' })
    if (token) headers.set('Authorization', `Bearer ${token}`)
    const res = await fetch(`${API_BASE}/query/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    })
    if (!res.ok || !res.body) {
      let msg = `Query failed (${res.status})`
      try {
        const err = await res.json()
        if (typeof err.detail === 'string') msg = err.detail
      } catch {
        // ignore
      }
      handlers.onError?.(msg)
      return
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split('\n\n')
      buffer = blocks.pop() ?? ''

      for (const block of blocks) {
        let eventType = 'message'
        let dataLine = ''
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) eventType = line.slice(6).trim()
          if (line.startsWith('data:')) dataLine += line.slice(5).trim()
        }
        if (!dataLine) continue
        try {
          const parsed = JSON.parse(dataLine)
          if (eventType === 'meta') handlers.onMeta?.(parsed)
          else if (eventType === 'token') handlers.onToken?.(String(parsed.text ?? ''))
          else if (eventType === 'citations') handlers.onCitations?.(parsed.items ?? [])
          else if (eventType === 'done') handlers.onDone?.(parsed)
          else if (eventType === 'error') handlers.onError?.(String(parsed.detail ?? 'Stream error'))
        } catch {
          // ignore malformed event chunk
        }
      }
    }
  },
  listDiscoveries: (params: { document_id?: string; category?: string } = {}) => {
    const qs = new URLSearchParams()
    if (params.document_id) qs.set('document_id', params.document_id)
    if (params.category) qs.set('category', params.category)
    const query = qs.toString()
    return apiFetch<{ count: number; items: DiscoveryItem[] }>(`/discoveries${query ? `?${query}` : ''}`)
  },
  analyzeDiscoveries: (documentId: string) =>
    apiFetch<{ document_id: string; count: number; items: DiscoveryItem[] }>(
      `/discoveries/analyze/${documentId}`,
      { method: 'POST' }
    ),
  deleteDiscovery: async (id: string) => {
    const token = getStoredToken()
    const headers = new Headers()
    if (token) headers.set('Authorization', `Bearer ${token}`)
    const res = await fetch(`${API_BASE}/discoveries/${id}`, { method: 'DELETE', headers })
    if (!res.ok) throw new Error(`Failed to dismiss discovery (${res.status})`)
  },
  getGraph: (params: { entity_type?: string; relationship_type?: string } = {}) => {
    const qs = new URLSearchParams()
    if (params.entity_type) qs.set('entity_type', params.entity_type)
    if (params.relationship_type) qs.set('relationship_type', params.relationship_type)
    const query = qs.toString()
    return apiFetch<GraphResponse>(`/graph${query ? `?${query}` : ''}`)
  },
  extractGraphAll: () =>
    apiFetch<{ documents_processed: number; total_edges_created: number }>('/graph/extract-all', {
      method: 'POST',
    }),
  updateRelationshipStatus: (id: string, verification_status: 'unverified' | 'verified' | 'rejected') =>
    apiFetch<{ id: string; verification_status: string }>(`/graph/relationships/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ verification_status }),
    }),
  getTimeline: (event_type?: string) => {
    const query = event_type ? `?event_type=${encodeURIComponent(event_type)}` : ''
    return apiFetch<{ count: number; items: TimelineEventItem[] }>(`/timeline${query}`)
  },
  extractTimelineAll: () =>
    apiFetch<{ documents_processed: number; events_created: number }>('/timeline/extract-all', {
      method: 'POST',
    }),
  getContradictions: (status?: string) => {
    const query = status ? `?status=${encodeURIComponent(status)}` : ''
    return apiFetch<{ count: number; items: ContradictionItem[] }>(`/contradictions${query}`)
  },
  scanContradictions: () =>
    apiFetch<{ documents_scanned: number; contradictions_found: number }>('/contradictions/scan', {
      method: 'POST',
    }),
  updateContradictionStatus: (id: string, resolution_status: ContradictionItem['resolution_status']) =>
    apiFetch<{ id: string; resolution_status: string }>(`/contradictions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ resolution_status }),
    }),
  getGaps: (status?: string) => {
    const query = status ? `?status=${encodeURIComponent(status)}` : ''
    return apiFetch<{
      count: number
      items: Array<{
        id: string
        document_id: string | null
        document_title: string | null
        gap_type: string
        title: string
        description: string
        status: string
        created_at: string
      }>
    }>(`/gaps${query}`)
  },
  scanGaps: () => apiFetch<{ documents_scanned: number; gaps_found: number }>('/gaps/scan', { method: 'POST' }),
  updateGapStatus: (id: string, status: string) =>
    apiFetch<{ id: string; status: string }>(`/gaps/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  getEvidenceAudit: () =>
    apiFetch<{
      count: number
      items: Array<{
        id: string
        content: string
        classification: string
        citation_count: number
        retrieval_mode: string | null
        insufficient_evidence: boolean
      }>
    }>('/evidence'),
  getRecurringMistakes: () =>
    apiFetch<{
      documents_analyzed: number
      patterns: Array<{
        pattern: string
        distinction_note: string
        documents: Array<{ id: string; title: string; document_type: string; document_date: string | null }>
      }>
    }>('/mistakes/recurring'),
  runWhatIf: (scenario: string) =>
    apiFetch<{
      scenario: string
      hypothetical_note: string
      has_evidence: boolean
      documented_risks: Array<{
        document_id: string
        document_title: string
        document_date: string | null
        excerpt: string
      }>
    }>('/what-if', { method: 'POST', body: JSON.stringify({ scenario }) }),
  getAnalyticsUsage: () =>
    apiFetch<{
      total_llm_calls: number
      prompt_tokens: number
      completion_tokens: number
      total_tokens: number
      avg_llm_latency_ms: number
      error_count: number
      total_documents: number
      total_chunks: number
      retrieval_mode_usage: Array<{ retrieval_mode: string; count: number }>
    }>('/analytics/usage'),
  getEvaluationRuns: () =>
    apiFetch<{
      count: number
      items: Array<{
        id: string
        run_name: string
        retrieval_mode: string
        dataset_size: number
        created_at: string
        metrics: {
          mode: string
          recall_at_k: number
          precision_at_k: number
          mrr: number
          ndcg_at_k: number
          avg_latency_ms: number
          avg_embedding_latency_ms: number
          k: number
        }
      }>
    }>('/evaluation/runs'),
  runEvaluation: (top_k = 3) =>
    apiFetch<{
      run_name: string
      dataset_size: number
      k: number
      results: Array<{
        mode: string
        recall_at_k: number
        precision_at_k: number
        mrr: number
        ndcg_at_k: number
        avg_latency_ms: number
        avg_embedding_latency_ms: number
      }>
    }>('/evaluation/run', { method: 'POST', body: JSON.stringify({ top_k }) }),
  getSettings: () =>
    apiFetch<{
      organization_name: string
      organization_slug: string
      default_retrieval_mode: RetrievalMode
      default_top_k: number
      chunk_size: number
      chunk_overlap: number
      reranker_enabled: boolean
      llm_provider: string
      llm_model: string
      llm_configured: boolean
      embedding_model: string
      reranker_model: string
      qdrant_mode: string
    }>('/settings'),
  updateSettings: (payload: {
    default_retrieval_mode: RetrievalMode
    default_top_k: number
    chunk_size: number
    chunk_overlap: number
    reranker_enabled: boolean
  }) =>
    apiFetch<{
      default_retrieval_mode: RetrievalMode
      default_top_k: number
      chunk_size: number
      chunk_overlap: number
      reranker_enabled: boolean
    }>('/settings', { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteDocument: async (id: string) => {
    const token = getStoredToken()
    const headers = new Headers()
    if (token) headers.set('Authorization', `Bearer ${token}`)
    const res = await fetch(`${API_BASE}/documents/${id}`, { method: 'DELETE', headers })
    if (!res.ok) {
      let msg = `Delete failed (${res.status})`
      try {
        const err = await res.json()
        if (typeof err.detail === 'string') msg = err.detail
      } catch {
        // ignore
      }
      throw new Error(msg)
    }
  },
}

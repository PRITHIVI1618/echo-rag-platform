export interface UserProfile {
  id: string
  email: string
  full_name: string
  role: string
  organization_id: string
  organization_name: string | null
  is_active: boolean
  created_at: string
}

export interface TokenResponse {
  access_token: string
  token_type: string
  expires_in_minutes: number
  user: UserProfile
}

export interface HealthResponse {
  app: string
  environment: string
  status: string
  database: { status: string; dialect?: string; error?: string }
  qdrant: {
    status: string
    mode?: string
    collection?: string
    collection_exists?: boolean
    collections_count?: number
    points_count?: number
    vector_size?: number
    error?: string
  }
  embeddings: {
    model: string
    loaded: boolean
    reranker_enabled: boolean
    reranker_model: string
  }
  llm: {
    provider: string
    model: string
    configured: boolean
  }
}

export interface Department {
  id: string
  name: string
  code: string | null
  description: string | null
  created_at: string
}

export interface Project {
  id: string
  name: string
  code: string | null
  department_id: string | null
  status: string
  description: string | null
  created_at: string
}

export interface DocumentSummary {
  id: string
  title: string
  filename: string
  file_extension: string
  file_size_bytes: number
  document_type: string
  author: string | null
  department_id: string | null
  project_id: string | null
  document_date: string | null
  page_count: number | null
  status: 'uploaded' | 'processing' | 'extracted' | 'embedding' | 'indexed' | 'failed'
  error_message: string | null
  current_version: number
  chunk_count: number
  created_at: string
  updated_at: string
}

export interface DocumentVersion {
  id: string
  version_number: number
  sha256_hash: string
  change_summary: string | null
  created_at: string
}

export interface DocumentDetail extends DocumentSummary {
  sha256_hash: string
  mime_type: string | null
  metadata_json: Record<string, unknown>
  versions: DocumentVersion[]
}

export interface DocumentChunk {
  id: string
  chunk_index: number
  version_number: number
  content: string
  token_count: number
  page_number: number | null
  section_title: string | null
  heading_path: string | null
  source_location: string | null
  embedding_model: string | null
  vector_dimension: number | null
  metadata_json: Record<string, unknown>
}

export interface DocumentListResponse {
  items: DocumentSummary[]
  total: number
  limit: number
  offset: number
}

export interface DocumentChunksListResponse {
  document_id: string
  items: DocumentChunk[]
  total: number
  limit: number
  offset: number
}

export type RetrievalMode = 'hybrid' | 'dense' | 'bm25' | 'hybrid_rerank'

export interface RetrievedChunkItem {
  source_index?: number
  chunk_id: string
  document_id: string
  document_title: string
  content: string
  page_number: number | null
  section_title: string | null
  document_date: string | null
  final_score: number
}

export interface CitationItem {
  id?: string
  source_index?: number
  chunk_id: string | null
  document_id: string
  document_title: string
  page_number: number | null
  section_title: string | null
  passage: string
  document_date: string | null
  relevance_score: number | null
}

export interface ConversationSummary {
  id: string
  title: string
  mode: string
  created_at: string
  updated_at: string
}

export interface MessageItem {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  intent: string | null
  retrieval_mode: string | null
  insufficient_evidence: boolean
  model_name: string | null
  latency_ms: number | null
  created_at: string
  citations: CitationItem[]
}

export interface ConversationDetail extends ConversationSummary {
  messages: MessageItem[]
}

export interface DiscoveryItem {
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

export interface GraphNodeData {
  id: string
  label: string
  entity_type: string
  description: string | null
  document_id: string | null
}

export interface GraphEdgeData {
  id: string
  source: string
  target: string
  relationship_type: string
  supporting_evidence: string
  source_document_id: string
  source_document_title: string
  extraction_method: string
  verification_status: 'unverified' | 'verified' | 'rejected'
  created_at: string
}

export interface GraphResponse {
  nodes: GraphNodeData[]
  edges: GraphEdgeData[]
  stats: { node_count: number; edge_count: number }
}

export interface TimelineEventItem {
  id: string
  document_id: string
  document_title: string
  document_type: string
  event_type: string
  title: string
  description: string
  event_date: string | null
  document_date: string | null
  has_date_conflict: boolean
  created_at: string
}

export interface ContradictionItem {
  id: string
  doc_a_id: string
  doc_a_title: string
  doc_a_date: string | null
  doc_b_id: string
  doc_b_title: string
  doc_b_date: string | null
  statement_a: string
  statement_b: string
  explanation: string
  resolution_status:
    | 'needs_investigation'
    | 'confirmed'
    | 'resolved'
    | 'outdated'
    | 'context_dependent'
    | 'false_positive'
  created_at: string
}

export interface DashboardMetrics {
  total_documents: number
  indexed_documents: number
  processing_documents: number
  failed_documents: number
  total_chunks: number
  historical_incidents: number
  discovered_relationships: number
  unresolved_contradictions: number
  knowledge_gaps: number
  conversations_count: number
  recent_documents: Array<{
    id: string
    title: string
    document_type: string
    status: string
    created_at: string
  }>
  status_breakdown: Record<string, number>
}

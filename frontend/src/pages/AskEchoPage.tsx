import React, { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Send,
  Plus,
  Trash2,
  MessageSquareText,
  ShieldAlert,
  ExternalLink,
  BookOpen,
  Sparkles,
} from 'lucide-react'
import { api } from '../services/api'
import type { CitationItem, RetrievalMode, RetrievedChunkItem } from '../types/api'

interface LocalMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  intent?: string | null
  retrievalMode?: string | null
  insufficientEvidence?: boolean
  latencyMs?: number | null
  citations?: CitationItem[]
}

const STARTER_PROMPTS = [
  'Have we attempted an async Kafka payment migration before, and what happened?',
  'Why was the global multi-region active-active database rejected?',
  'Does the Project Horizon proposal conflict with lessons from Project Atlas?',
  'What information is missing from Decision Record DR-2024-09?',
]

const DOC_TYPES = [
  '',
  'post_mortem',
  'decision_record',
  'proposal',
  'incident',
  'report',
  'policy',
  'meeting_minutes',
  'research',
]

export function AskEchoPage() {
  const queryClient = useQueryClient()
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<LocalMessage[]>([])
  const [input, setInput] = useState('')
  const [mode, setMode] = useState<RetrievalMode>('hybrid')
  const [docType, setDocType] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamError, setStreamError] = useState<string | null>(null)
  const [evidenceChunks, setEvidenceChunks] = useState<RetrievedChunkItem[]>([])
  const [selectedCitationKey, setSelectedCitationKey] = useState<string | null>(null)

  const { data: conversations } = useQuery({
    queryKey: ['conversations'],
    queryFn: api.listConversations,
  })

  const deleteConvMutation = useMutation({
    mutationFn: (id: string) => api.deleteConversation(id),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ['conversations'] })
      if (activeConversationId === id) {
        handleNewConversation()
      }
    },
  })

  const handleNewConversation = () => {
    setActiveConversationId(null)
    setMessages([])
    setEvidenceChunks([])
    setStreamError(null)
    setSelectedCitationKey(null)
  }

  const handleSelectConversation = async (id: string) => {
    setStreamError(null)
    try {
      const detail = await api.getConversation(id)
      setActiveConversationId(detail.id)
      setMessages(
        detail.messages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .map((m) => ({
            id: m.id,
            role: m.role as 'user' | 'assistant',
            content: m.content,
            intent: m.intent,
            retrievalMode: m.retrieval_mode,
            insufficientEvidence: m.insufficient_evidence,
            latencyMs: m.latency_ms,
            citations: m.citations,
          }))
      )
      const lastWithCits = [...detail.messages].reverse().find((m) => m.citations?.length)
      if (lastWithCits?.citations) {
        setEvidenceChunks(
          lastWithCits.citations.map((c, idx) => ({
            source_index: idx + 1,
            chunk_id: c.chunk_id ?? `${c.document_id}-${idx}`,
            document_id: c.document_id,
            document_title: c.document_title,
            content: c.passage,
            page_number: c.page_number,
            section_title: c.section_title,
            document_date: c.document_date,
            final_score: c.relevance_score ?? 0,
          }))
        )
      } else {
        setEvidenceChunks([])
      }
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : 'Failed to load conversation.')
    }
  }

  const submitQuery = async (queryText: string) => {
    const trimmed = queryText.trim()
    if (!trimmed || streaming) return
    setInput('')
    setStreamError(null)
    setStreaming(true)
    setSelectedCitationKey(null)

    const userMsgId = `u-${Date.now()}`
    const assistantMsgId = `a-${Date.now()}`
    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', content: trimmed },
      { id: assistantMsgId, role: 'assistant', content: '' },
    ])

    let accText = ''
    await api.streamQuery(
      {
        query: trimmed,
        mode,
        top_k: 6,
        conversation_id: activeConversationId,
        document_type: docType || null,
      },
      {
        onMeta: (meta) => {
          const convId = typeof meta.conversation_id === 'string' ? meta.conversation_id : null
          if (convId) setActiveConversationId(convId)
          const chunks = (meta.retrieved_chunks as RetrievedChunkItem[]) ?? []
          setEvidenceChunks(chunks)
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    intent: typeof meta.intent === 'string' ? meta.intent : null,
                    retrievalMode:
                      typeof meta.retrieval_mode === 'string' ? meta.retrieval_mode : mode,
                    latencyMs:
                      typeof meta.retrieval_latency_ms === 'number'
                        ? meta.retrieval_latency_ms
                        : null,
                  }
                : m
            )
          )
        },
        onToken: (text) => {
          accText += text
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantMsgId ? { ...m, content: accText } : m))
          )
        },
        onCitations: (items) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, citations: items as unknown as CitationItem[] }
                : m
            )
          )
        },
        onDone: (done) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    insufficientEvidence: Boolean(done.insufficient_evidence),
                    latencyMs:
                      typeof done.llm_latency_ms === 'number'
                        ? (m.latencyMs ?? 0) + done.llm_latency_ms
                        : m.latencyMs,
                  }
                : m
            )
          )
          queryClient.invalidateQueries({ queryKey: ['conversations'] })
        },
        onError: (detail) => {
          setStreamError(detail)
        },
      }
    )

    setStreaming(false)
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    void submitQuery(input)
  }

  const sortedEvidence = useMemo(() => evidenceChunks, [evidenceChunks])

  return (
    <div className="flex h-[calc(100vh-4rem)] gap-4">
      {/* Left: Conversations Sidebar */}
      <div className="flex w-60 shrink-0 flex-col rounded-xl border border-slate-800/80 bg-navy-900">
        <div className="border-b border-slate-800 p-3">
          <button
            onClick={handleNewConversation}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-500"
          >
            <Plus className="h-3.5 w-3.5" /> New Investigation
          </button>
        </div>
        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {conversations?.map((conv) => (
            <div
              key={conv.id}
              className={`group flex items-center justify-between rounded-lg px-2.5 py-2 text-xs transition-colors ${
                activeConversationId === conv.id
                  ? 'bg-indigo-500/20 text-indigo-100'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
              }`}
            >
              <button
                onClick={() => void handleSelectConversation(conv.id)}
                className="flex flex-1 items-center gap-2 truncate text-left"
              >
                <MessageSquareText className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{conv.title}</span>
              </button>
              <button
                title="Delete conversation"
                onClick={() => deleteConvMutation.mutate(conv.id)}
                className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          {(!conversations || conversations.length === 0) && (
            <p className="p-3 text-center text-[11px] text-slate-500">
              No saved investigations yet.
            </p>
          )}
        </div>
      </div>

      {/* Center: Chat Stream */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-800/80 bg-navy-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Ask ECHO</h2>
            <p className="text-[11px] text-slate-400">
              Evidence-grounded institutional memory query with citation verification
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as RetrievalMode)}
              className="rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-[11px] text-slate-200"
            >
              <option value="hybrid">Hybrid (RRF)</option>
              <option value="dense">Dense (Qdrant)</option>
              <option value="bm25">Keyword (BM25)</option>
              <option value="hybrid_rerank">Hybrid + Rerank</option>
            </select>
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
              className="rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-[11px] text-slate-200"
            >
              <option value="">All types</option>
              {DOC_TYPES.filter(Boolean).map((t) => (
                <option key={t} value={t}>
                  {t.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30">
                <Sparkles className="h-5 w-5" />
              </div>
              <h3 className="text-base font-medium text-white">Query your institutional memory</h3>
              <p className="mt-1 max-w-md text-xs text-slate-400">
                Ask about previous decisions, failed projects, incidents, contradictions, or missing outcomes.
              </p>
              <div className="mt-6 grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
                {STARTER_PROMPTS.map((p) => (
                  <button
                    key={p}
                    onClick={() => void submitQuery(p)}
                    className="rounded-lg border border-slate-800 bg-navy-950/70 p-3 text-left text-xs text-slate-300 transition-colors hover:border-indigo-500/50 hover:text-white"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-xl p-4 ${
                  msg.role === 'user'
                    ? 'ml-auto max-w-[82%] bg-indigo-600/20 text-indigo-50 ring-1 ring-indigo-500/30'
                    : 'mr-auto max-w-[92%] border border-slate-800 bg-navy-950/70 text-slate-100'
                }`}
              >
                {msg.role === 'assistant' && (msg.intent || msg.retrievalMode) && (
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                    {msg.intent && (
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-indigo-300">
                        {msg.intent.replace(/_/g, ' ')}
                      </span>
                    )}
                    {msg.retrievalMode && (
                      <span className="rounded bg-slate-800 px-1.5 py-0.5">
                        mode: {msg.retrievalMode}
                      </span>
                    )}
                    {msg.latencyMs != null && <span>{msg.latencyMs} ms</span>}
                  </div>
                )}

                {msg.insufficientEvidence && (
                  <div className="mb-2 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    Insufficient evidence in the indexed knowledge base.
                  </div>
                )}

                <p className="whitespace-pre-wrap text-sm leading-relaxed">
                  {msg.content || (streaming ? 'Searching institutional memory…' : '')}
                </p>

                {msg.citations && msg.citations.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-800/80 pt-2.5">
                    {msg.citations.map((c, idx) => {
                      const key = `${msg.id}-${idx}`
                      return (
                        <button
                          key={key}
                          onClick={() => setSelectedCitationKey(c.chunk_id ?? c.document_id)}
                          className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-200 ring-1 ring-indigo-500/30 hover:bg-indigo-500/25"
                        >
                          [{c.source_index ?? idx + 1}] {c.document_title}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            ))
          )}

          {streamError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {streamError}
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="border-t border-slate-800 p-3">
          <div className="flex items-center gap-2">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about historical decisions, incidents, contradictions, or lessons…"
              className="flex-1 rounded-lg border border-slate-700 bg-navy-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-indigo-500"
            />
            <button
              type="submit"
              disabled={streaming || !input.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              {streaming ? 'Streaming…' : 'Ask'}
            </button>
          </div>
        </form>
      </div>

      {/* Right: Evidence Side Panel */}
      <div className="flex w-80 shrink-0 flex-col overflow-hidden rounded-xl border border-slate-800/80 bg-navy-900">
        <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3">
          <BookOpen className="h-4 w-4 text-indigo-400" />
          <h3 className="text-xs font-semibold text-white">
            Evidence Panel ({sortedEvidence.length})
          </h3>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-3">
          {sortedEvidence.map((chunk, idx) => {
            const isSelected =
              selectedCitationKey === chunk.chunk_id ||
              selectedCitationKey === chunk.document_id
            return (
              <div
                key={`${chunk.chunk_id}-${idx}`}
                className={`rounded-lg border p-3 text-xs transition-colors ${
                  isSelected
                    ? 'border-indigo-500/70 bg-indigo-500/10'
                    : 'border-slate-800 bg-navy-950/70'
                }`}
              >
                <div className="mb-1 flex items-start justify-between gap-2">
                  <span className="font-medium text-indigo-300">
                    [{chunk.source_index ?? idx + 1}] {chunk.document_title}
                  </span>
                  <Link
                    to={`/documents/${chunk.document_id}`}
                    className="shrink-0 text-slate-400 hover:text-indigo-300"
                    title="Open source document"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                </div>
                <p className="mb-2 text-[10px] text-slate-400">
                  {chunk.section_title ?? 'General'}
                  {chunk.page_number ? ` · p.${chunk.page_number}` : ''}
                  {chunk.document_date ? ` · ${chunk.document_date}` : ''}
                  {` · score ${chunk.final_score.toFixed(3)}`}
                </p>
                <p className="whitespace-pre-wrap leading-relaxed text-slate-300">
                  {chunk.content}
                </p>
              </div>
            )
          })}
          {sortedEvidence.length === 0 && (
            <p className="p-3 text-center text-[11px] text-slate-500">
              Retrieved source passages and validated citations will appear here.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

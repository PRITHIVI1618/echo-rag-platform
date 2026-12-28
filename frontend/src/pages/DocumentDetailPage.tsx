import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, RefreshCw, Trash2, Search } from 'lucide-react'
import { api } from '../services/api'

export function DocumentDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [chunkSearch, setChunkSearch] = useState('')

  const { data: doc, isLoading, error } = useQuery({
    queryKey: ['document', id],
    queryFn: () => api.getDocument(id!),
    enabled: Boolean(id),
  })

  const { data: chunks } = useQuery({
    queryKey: ['document-chunks', id, chunkSearch],
    queryFn: () => api.getDocumentChunks(id!, chunkSearch.trim() || undefined),
    enabled: Boolean(id),
  })

  const reindexMutation = useMutation({
    mutationFn: () => api.reindexDocument(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['document', id] })
      queryClient.invalidateQueries({ queryKey: ['document-chunks', id] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteDocument(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
      navigate('/repository')
    },
  })

  if (isLoading) {
    return <p className="text-sm text-slate-400">Loading document details…</p>
  }
  if (error || !doc) {
    return (
      <div className="space-y-4">
        <Link to="/repository" className="inline-flex items-center gap-1.5 text-xs text-indigo-300">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Repository
        </Link>
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          Failed to load document: {error ? (error as Error).message : 'Not found'}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link to="/repository" className="mb-2 inline-flex items-center gap-1.5 text-xs text-indigo-300 hover:text-indigo-200">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Repository
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight text-white">{doc.title}</h2>
          <p className="mt-1 text-xs text-slate-400">
            {doc.filename} · {doc.document_type.replace(/_/g, ' ')} · status: <strong className="text-slate-200">{doc.status}</strong>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => reindexMutation.mutate()}
            disabled={reindexMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {reindexMutation.isPending ? 'Reindexing…' : 'Reindex'}
          </button>
          <button
            onClick={() => {
              if (window.confirm(`Delete "${doc.title}" and all indexed vectors?`)) {
                deleteMutation.mutate()
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        </div>
      </div>

      {doc.error_message && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          Processing error: {doc.error_message}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-navy-900 p-4">
          <p className="text-[11px] text-slate-400">Chunks Indexed</p>
          <p className="mt-1 text-xl font-semibold text-white">{doc.chunk_count}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-navy-900 p-4">
          <p className="text-[11px] text-slate-400">Pages</p>
          <p className="mt-1 text-xl font-semibold text-white">{doc.page_count ?? '—'}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-navy-900 p-4">
          <p className="text-[11px] text-slate-400">Author</p>
          <p className="mt-1 truncate text-sm font-medium text-white">{doc.author ?? 'Unknown'}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-navy-900 p-4">
          <p className="text-[11px] text-slate-400">Document Date</p>
          <p className="mt-1 text-sm font-medium text-white">
            {doc.document_date ? doc.document_date.slice(0, 10) : 'Not recorded'}
          </p>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-navy-900 p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-white">
            Extracted Chunks &amp; Provenance ({chunks?.total ?? 0})
          </h3>
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
            <input
              value={chunkSearch}
              onChange={(e) => setChunkSearch(e.target.value)}
              placeholder="Filter chunks…"
              className="w-full rounded-lg border border-slate-700 bg-navy-950 py-1.5 pl-8 pr-3 text-xs text-white outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div className="space-y-3">
          {chunks?.items.map((chunk) => (
            <div
              key={chunk.id}
              className="rounded-lg border border-slate-800 bg-navy-950/70 p-4"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <span className="font-medium text-indigo-300">{chunk.source_location}</span>
                <span>
                  ~{chunk.token_count} tok · {chunk.embedding_model ?? 'unembedded'}
                  {chunk.vector_dimension ? ` (${chunk.vector_dimension}d)` : ''}
                </span>
              </div>
              <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-200">
                {chunk.content}
              </p>
            </div>
          ))}
          {chunks && chunks.items.length === 0 && (
            <p className="text-xs text-slate-500">No chunks match the current filter.</p>
          )}
        </div>
      </div>
    </div>
  )
}

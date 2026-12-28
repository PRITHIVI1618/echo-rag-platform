import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  FileText,
  Upload,
  RefreshCw,
  Trash2,
  Search,
  AlertCircle,
  CheckCircle2,
  Clock,
} from 'lucide-react'
import { api } from '../services/api'
import type { DocumentSummary } from '../types/api'

const DOC_TYPES = [
  'report',
  'post_mortem',
  'incident',
  'decision_record',
  'proposal',
  'policy',
  'meeting_minutes',
  'research',
  'other',
]

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function StatusPill({ status }: { status: DocumentSummary['status'] }) {
  if (status === 'indexed') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
        <CheckCircle2 className="h-3 w-3" /> indexed
      </span>
    )
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-300 ring-1 ring-rose-500/30">
        <AlertCircle className="h-3 w-3" /> failed
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30">
      <Clock className="h-3 w-3" /> {status}
    </span>
  )
}

export function RepositoryPage() {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [showUpload, setShowUpload] = useState(false)

  // Upload form state
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [docType, setDocType] = useState('report')
  const [author, setAuthor] = useState('')
  const [docDate, setDocDate] = useState('')
  const [uploadError, setUploadError] = useState<string | null>(null)

  const { data, isLoading, error } = useQuery({
    queryKey: ['documents', statusFilter, typeFilter, search],
    queryFn: () =>
      api.listDocuments({
        status: statusFilter || undefined,
        document_type: typeFilter || undefined,
        search: search.trim() || undefined,
      }),
  })

  const uploadMutation = useMutation({
    mutationFn: (formData: FormData) => api.uploadDocument(formData),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
      setShowUpload(false)
      setFile(null)
      setTitle('')
      setAuthor('')
      setDocDate('')
      setUploadError(null)
    },
    onError: (err: Error) => {
      setUploadError(err.message)
    },
  })

  const reindexMutation = useMutation({
    mutationFn: (id: string) => api.reindexDocument(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteDocument(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
    },
  })

  const handleUploadSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) {
      setUploadError('Please select a PDF, DOCX, TXT, or Markdown file.')
      return
    }
    setUploadError(null)
    const fd = new FormData()
    fd.append('file', file)
    if (title.trim()) fd.append('title', title.trim())
    fd.append('document_type', docType)
    if (author.trim()) fd.append('author', author.trim())
    if (docDate) fd.append('document_date', docDate)
    uploadMutation.mutate(fd)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-white">Knowledge Repository</h2>
          <p className="mt-1 text-sm text-slate-400">
            Ingest institutional records with structure-aware chunking, local BGE embeddings, and Qdrant indexing.
          </p>
        </div>
        <button
          onClick={() => setShowUpload((v) => !v)}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-500"
        >
          <Upload className="h-4 w-4" />
          Upload Document
        </button>
      </div>

      {showUpload && (
        <form
          onSubmit={handleUploadSubmit}
          className="space-y-4 rounded-xl border border-slate-700/80 bg-navy-900 p-6"
        >
          <h3 className="text-sm font-semibold text-white">Upload &amp; Index Document</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-slate-300">File (.pdf, .docx, .txt, .md)</label>
              <input
                type="file"
                accept=".pdf,.docx,.txt,.md"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-xs text-slate-200 file:mr-3 file:rounded file:border-0 file:bg-indigo-600/20 file:px-2.5 file:py-1 file:text-xs file:text-indigo-200"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-300">Document type</label>
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-xs text-slate-200"
              >
                {DOC_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-300">Title (optional, auto-detected)</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Project Atlas Post-Mortem"
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-slate-300">Author (optional)</label>
                <input
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">Document date</label>
                <input
                  type="date"
                  value={docDate}
                  onChange={(e) => setDocDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          </div>

          {uploadError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {uploadError}
            </div>
          )}

          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={uploadMutation.isPending}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {uploadMutation.isPending ? 'Extracting & Embedding…' : 'Upload & Index'}
            </button>
            <button
              type="button"
              onClick={() => setShowUpload(false)}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search documents by title or filename…"
            className="w-full rounded-lg border border-slate-800 bg-navy-900 py-2 pl-9 pr-3 text-xs text-white outline-none focus:border-indigo-500"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-800 bg-navy-900 px-3 py-2 text-xs text-slate-200"
        >
          <option value="">All statuses</option>
          <option value="indexed">indexed</option>
          <option value="processing">processing</option>
          <option value="failed">failed</option>
        </select>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-lg border border-slate-800 bg-navy-900 px-3 py-2 text-xs text-slate-200"
        >
          <option value="">All types</option>
          {DOC_TYPES.map((t) => (
            <option key={t} value={t}>
              {t.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          Failed to load documents: {(error as Error).message}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-800/80 bg-navy-900">
        {isLoading ? (
          <div className="p-8 text-center text-sm text-slate-400">Loading documents…</div>
        ) : data && data.items.length > 0 ? (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-navy-950/60 text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Document</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Chunks</th>
                <th className="px-4 py-3 font-medium">Size</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {data.items.map((doc) => (
                <tr key={doc.id} className="hover:bg-slate-800/30">
                  <td className="px-4 py-3">
                    <Link
                      to={`/documents/${doc.id}`}
                      className="flex items-center gap-2 font-medium text-indigo-300 hover:text-indigo-200"
                    >
                      <FileText className="h-4 w-4 shrink-0" />
                      <span className="truncate max-w-xs">{doc.title}</span>
                    </Link>
                    <p className="mt-0.5 text-[11px] text-slate-500">{doc.filename}</p>
                    {doc.error_message && (
                      <p className="mt-1 text-[11px] text-rose-300">{doc.error_message}</p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-300">{doc.document_type.replace(/_/g, ' ')}</td>
                  <td className="px-4 py-3">
                    <StatusPill status={doc.status} />
                  </td>
                  <td className="px-4 py-3 text-slate-300">{doc.chunk_count}</td>
                  <td className="px-4 py-3 text-slate-400">{formatBytes(doc.file_size_bytes)}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        title="Reindex document"
                        onClick={() => reindexMutation.mutate(doc.id)}
                        disabled={reindexMutation.isPending}
                        className="rounded-md border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        title="Delete document"
                        onClick={() => {
                          if (window.confirm(`Delete "${doc.title}" and all indexed vectors?`)) {
                            deleteMutation.mutate(doc.id)
                          }
                        }}
                        disabled={deleteMutation.isPending}
                        className="rounded-md border border-slate-700 p-1.5 text-rose-300 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="p-10 text-center">
            <FileText className="mx-auto mb-3 h-8 w-8 text-slate-600" />
            <p className="text-sm text-slate-300">No documents found</p>
            <p className="mt-1 text-xs text-slate-500">
              Upload a PDF, DOCX, TXT, or Markdown file to index it into ECHO.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

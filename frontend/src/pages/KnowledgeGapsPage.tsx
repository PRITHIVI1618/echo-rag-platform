import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SearchX, RefreshCw, ExternalLink } from 'lucide-react'
import { api } from '../services/api'

const GAP_STATUSES = ['open', 'acknowledged', 'resolved', 'dismissed'] as const

export function KnowledgeGapsPage() {
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['gaps', statusFilter],
    queryFn: () => api.getGaps(statusFilter || undefined),
  })

  const scanMutation = useMutation({
    mutationFn: api.scanGaps,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['gaps'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
    },
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => api.updateGapStatus(id, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['gaps'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
    },
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-white">Knowledge Gaps</h2>
          <p className="mt-1 text-sm text-slate-400">
            Missing rationales, undocumented outcomes, and unreferenced historical precedents inside your indexed corpus.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-navy-900 px-3 py-2 text-xs text-slate-200"
          >
            <option value="">All statuses</option>
            {GAP_STATUSES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <button
            onClick={() => scanMutation.mutate()}
            disabled={scanMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanMutation.isPending ? 'animate-spin' : ''}`} />
            {scanMutation.isPending ? 'Scanning…' : 'Scan for Gaps'}
          </button>
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-slate-400">Loading knowledge gaps…</p>
      ) : data && data.items.length > 0 ? (
        <div className="space-y-3">
          {data.items.map((g) => (
            <div key={g.id} className="rounded-xl border border-slate-800 bg-navy-900 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-medium text-amber-200 ring-1 ring-amber-500/30">
                    {g.gap_type.replace(/_/g, ' ')}
                  </span>
                  <h3 className="mt-2 text-sm font-semibold text-white">{g.title}</h3>
                </div>
                <select
                  value={g.status}
                  onChange={(e) => updateMutation.mutate({ id: g.id, status: e.target.value })}
                  className="rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1 text-xs text-slate-200"
                >
                  {GAP_STATUSES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-300">{g.description}</p>
              {g.document_id && (
                <Link to={`/documents/${g.document_id}`} className="mt-2 inline-flex items-center gap-1 text-xs text-indigo-300 hover:underline">
                  <ExternalLink className="h-3 w-3" /> {g.document_title ?? 'View source document'}
                </Link>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-navy-900 p-10 text-center">
          <SearchX className="mx-auto mb-3 h-8 w-8 text-slate-600" />
          <p className="text-sm text-slate-300">No knowledge gaps recorded yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Click &ldquo;Scan for Gaps&rdquo; to inspect indexed documents for missing outcomes or references.
          </p>
        </div>
      )}
    </div>
  )
}

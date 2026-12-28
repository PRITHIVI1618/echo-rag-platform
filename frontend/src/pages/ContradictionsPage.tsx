import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, RefreshCw, ExternalLink } from 'lucide-react'
import { api } from '../services/api'
import type { ContradictionItem } from '../types/api'

const STATUSES: ContradictionItem['resolution_status'][] = [
  'needs_investigation',
  'confirmed',
  'resolved',
  'outdated',
  'context_dependent',
  'false_positive',
]

export function ContradictionsPage() {
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['contradictions', statusFilter],
    queryFn: () => api.getContradictions(statusFilter || undefined),
  })

  const scanMutation = useMutation({
    mutationFn: api.scanContradictions,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['contradictions'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
    },
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: ContradictionItem['resolution_status'] }) =>
      api.updateContradictionStatus(id, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['contradictions'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
    },
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-white">Contradiction Explorer</h2>
          <p className="mt-1 text-sm text-slate-400">
            Identify conflicting claims across documents and triage genuine contradictions vs. outdated or context-dependent changes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-navy-900 px-3 py-2 text-xs text-slate-200"
          >
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <button
            onClick={() => scanMutation.mutate()}
            disabled={scanMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanMutation.isPending ? 'animate-spin' : ''}`} />
            {scanMutation.isPending ? 'Scanning…' : 'Scan Documents'}
          </button>
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-slate-400">Loading contradictions…</p>
      ) : data && data.items.length > 0 ? (
        <div className="space-y-4">
          {data.items.map((c) => (
            <div key={c.id} className="rounded-xl border border-slate-800 bg-navy-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-200 ring-1 ring-amber-500/30">
                  <AlertTriangle className="h-3.5 w-3.5" /> Potential Contradiction
                </span>
                <select
                  value={c.resolution_status}
                  onChange={(e) =>
                    updateMutation.mutate({
                      id: c.id,
                      status: e.target.value as ContradictionItem['resolution_status'],
                    })
                  }
                  className="rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1 text-xs text-slate-200"
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-lg border border-slate-800 bg-navy-950/70 p-4">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <Link to={`/documents/${c.doc_a_id}`} className="inline-flex items-center gap-1 font-medium text-indigo-300 hover:underline">
                      {c.doc_a_title} <ExternalLink className="h-3 w-3" />
                    </Link>
                    <span className="text-slate-500">{c.doc_a_date?.slice(0, 10) ?? 'undated'}</span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-200">{c.statement_a}</p>
                </div>
                <div className="rounded-lg border border-slate-800 bg-navy-950/70 p-4">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <Link to={`/documents/${c.doc_b_id}`} className="inline-flex items-center gap-1 font-medium text-rose-300 hover:underline">
                      {c.doc_b_title} <ExternalLink className="h-3 w-3" />
                    </Link>
                    <span className="text-slate-500">{c.doc_b_date?.slice(0, 10) ?? 'undated'}</span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-200">{c.statement_b}</p>
                </div>
              </div>

              <p className="text-xs text-slate-400">{c.explanation}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-navy-900 p-10 text-center">
          <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-slate-600" />
          <p className="text-sm text-slate-300">No contradictions detected</p>
          <p className="mt-1 text-xs text-slate-500">
            Click &ldquo;Scan Documents&rdquo; to check indexed records for conflicting statements.
          </p>
        </div>
      )}
    </div>
  )
}

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Sparkles, AlertTriangle, ExternalLink, Trash2, Info } from 'lucide-react'
import { api } from '../services/api'

const CATEGORY_STYLES: Record<string, string> = {
  past_failure: 'bg-rose-500/15 text-rose-300 ring-rose-500/30',
  rejected_decision: 'bg-amber-500/15 text-amber-300 ring-amber-500/30',
  incident: 'bg-orange-500/15 text-orange-300 ring-orange-500/30',
  policy: 'bg-sky-500/15 text-sky-300 ring-sky-500/30',
  related_experience: 'bg-indigo-500/15 text-indigo-300 ring-indigo-500/30',
}

export function ProactiveDiscoveriesPage() {
  const queryClient = useQueryClient()
  const [selectedDocId, setSelectedDocId] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [analysisError, setAnalysisError] = useState<string | null>(null)

  const { data: docs } = useQuery({
    queryKey: ['documents', 'indexed'],
    queryFn: () => api.listDocuments({ status: 'indexed' }),
  })

  const { data: discoveries, isLoading } = useQuery({
    queryKey: ['discoveries', categoryFilter],
    queryFn: () => api.listDiscoveries({ category: categoryFilter || undefined }),
  })

  const analyzeMutation = useMutation({
    mutationFn: (docId: string) => api.analyzeDiscoveries(docId),
    onSuccess: () => {
      setAnalysisError(null)
      queryClient.invalidateQueries({ queryKey: ['discoveries'] })
    },
    onError: (err: Error) => setAnalysisError(err.message),
  })

  const dismissMutation = useMutation({
    mutationFn: (id: string) => api.deleteDiscovery(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['discoveries'] }),
  })

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-white">Proactive Discoveries</h2>
        <p className="mt-1 text-sm text-slate-400">
          Surface related historical projects, past failures, rejected decisions, and missing safeguards when evaluating any document or proposal.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-800 bg-navy-900 p-5">
        <div className="flex-1 min-w-[240px]">
          <label className="mb-1.5 block text-xs text-slate-300">Analyze document against institutional memory</label>
          <select
            value={selectedDocId}
            onChange={(e) => setSelectedDocId(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-xs text-white"
          >
            <option value="">Select an indexed document…</option>
            {docs?.items.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title} ({d.document_type.replace(/_/g, ' ')})
              </option>
            ))}
          </select>
        </div>
        <button
          disabled={!selectedDocId || analyzeMutation.isPending}
          onClick={() => selectedDocId && analyzeMutation.mutate(selectedDocId)}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          <Sparkles className="h-4 w-4" />
          {analyzeMutation.isPending ? 'Analyzing…' : 'Analyze Historical Connections'}
        </button>
        <div>
          <label className="mb-1.5 block text-xs text-slate-300">Filter category</label>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-xs text-slate-200"
          >
            <option value="">All categories</option>
            <option value="past_failure">Past failure</option>
            <option value="rejected_decision">Rejected decision</option>
            <option value="incident">Incident</option>
            <option value="policy">Policy</option>
            <option value="related_experience">Related experience</option>
          </select>
        </div>
      </div>

      {analysisError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          {analysisError}
        </div>
      )}

      <div className="flex items-start gap-2 rounded-lg border border-slate-800 bg-navy-900/60 px-4 py-2.5 text-[11px] text-slate-400">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-400" />
        <span>
          Semantic and keyword similarity indicate historical relevance for review — ECHO never claims causal relationships solely from similarity.
        </span>
      </div>

      {isLoading ? (
        <p className="text-sm text-slate-400">Loading discoveries…</p>
      ) : discoveries && discoveries.items.length > 0 ? (
        <div className="space-y-4">
          {discoveries.items.map((item) => (
            <div key={item.id} className="rounded-xl border border-slate-800 bg-navy-900 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ${
                        CATEGORY_STYLES[item.category] ?? CATEGORY_STYLES.related_experience
                      }`}
                    >
                      {item.category.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      relevance score {item.relevance_score.toFixed(3)}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-white">
                    <Link to={`/documents/${item.source_document_id}`} className="text-indigo-300 hover:underline">
                      {item.source_document_title}
                    </Link>
                    <span className="mx-2 text-slate-500">→</span>
                    <Link to={`/documents/${item.related_document_id}`} className="inline-flex items-center gap-1 text-emerald-300 hover:underline">
                      {item.related_document_title}
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </h3>
                </div>
                <button
                  onClick={() => dismissMutation.mutate(item.id)}
                  title="Dismiss discovery"
                  className="rounded-md border border-slate-700 p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <p className="mt-3 text-xs leading-relaxed text-slate-300">{item.explanation}</p>

              {item.shared_terms.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] uppercase tracking-wider text-slate-500">Shared terms:</span>
                  {item.shared_terms.map((t) => (
                    <span key={t} className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200">
                      {t}
                    </span>
                  ))}
                </div>
              )}

              {item.differences.length > 0 && (
                <div className="mt-3 space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                  <p className="flex items-center gap-1.5 text-[11px] font-medium text-amber-200">
                    <AlertTriangle className="h-3.5 w-3.5" /> Safeguards / Differences to Review
                  </p>
                  {item.differences.map((d, i) => (
                    <p key={i} className="text-[11px] text-amber-100/90">
                      • {d}
                    </p>
                  ))}
                </div>
              )}

              <div className="mt-3 rounded-lg border border-slate-800 bg-navy-950/70 p-3">
                <p className="mb-1 text-[10px] text-slate-400">
                  Supporting passage {item.source_location ? `(${item.source_location})` : ''}
                </p>
                <p className="whitespace-pre-wrap text-xs text-slate-300">{item.supporting_passage}</p>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-navy-900 p-10 text-center">
          <Sparkles className="mx-auto mb-3 h-8 w-8 text-slate-600" />
          <p className="text-sm text-slate-300">No proactive discoveries yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Select an indexed document above to compare it against your organization&apos;s historical records.
          </p>
        </div>
      )}
    </div>
  )
}

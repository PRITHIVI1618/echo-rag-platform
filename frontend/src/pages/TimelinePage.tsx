import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock, RefreshCw, AlertTriangle, ExternalLink } from 'lucide-react'
import { api } from '../services/api'

const EVENT_COLORS: Record<string, string> = {
  failure: 'bg-rose-500/15 text-rose-300 ring-rose-500/30',
  incident: 'bg-orange-500/15 text-orange-300 ring-orange-500/30',
  decision: 'bg-amber-500/15 text-amber-300 ring-amber-500/30',
  policy_change: 'bg-sky-500/15 text-sky-300 ring-sky-500/30',
  lesson: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30',
  milestone: 'bg-indigo-500/15 text-indigo-300 ring-indigo-500/30',
}

export function TimelinePage() {
  const queryClient = useQueryClient()
  const [eventFilter, setEventFilter] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['timeline', eventFilter],
    queryFn: () => api.getTimeline(eventFilter || undefined),
  })

  const extractMutation = useMutation({
    mutationFn: api.extractTimelineAll,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['timeline'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
    },
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-white">Institutional Timeline</h2>
          <p className="mt-1 text-sm text-slate-400">
            Chronological reconstruction separating actual event dates from document publication dates.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={eventFilter}
            onChange={(e) => setEventFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-navy-900 px-3 py-2 text-xs text-slate-200"
          >
            <option value="">All events</option>
            <option value="failure">failure</option>
            <option value="incident">incident</option>
            <option value="decision">decision</option>
            <option value="milestone">milestone</option>
            <option value="policy_change">policy change</option>
            <option value="lesson">lesson</option>
          </select>
          <button
            onClick={() => extractMutation.mutate()}
            disabled={extractMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${extractMutation.isPending ? 'animate-spin' : ''}`} />
            {extractMutation.isPending ? 'Extracting…' : 'Extract Timeline'}
          </button>
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-slate-400">Loading timeline…</p>
      ) : data && data.items.length > 0 ? (
        <div className="relative space-y-4 border-l border-slate-800 pl-6">
          {data.items.map((ev) => (
            <div key={ev.id} className="relative rounded-xl border border-slate-800 bg-navy-900 p-4">
              <span className="absolute -left-[31px] top-5 h-3 w-3 rounded-full bg-indigo-500 ring-4 ring-navy-950" />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-indigo-300">
                    {ev.event_date ?? 'Undated'}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${
                      EVENT_COLORS[ev.event_type] ?? EVENT_COLORS.milestone
                    }`}
                  >
                    {ev.event_type.replace(/_/g, ' ')}
                  </span>
                  {ev.has_date_conflict && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-200 ring-1 ring-amber-500/30">
                      <AlertTriangle className="h-3 w-3" /> date conflict
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-slate-500">
                  doc date: {ev.document_date ?? 'unknown'}
                </span>
              </div>
              <p className="mt-2 text-sm text-slate-100">{ev.description}</p>
              <Link
                to={`/documents/${ev.document_id}`}
                className="mt-2 inline-flex items-center gap-1 text-xs text-indigo-300 hover:underline"
              >
                <ExternalLink className="h-3 w-3" />
                {ev.document_title}
              </Link>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-navy-900 p-10 text-center">
          <Clock className="mx-auto mb-3 h-8 w-8 text-slate-600" />
          <p className="text-sm text-slate-300">No timeline events extracted yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Click &ldquo;Extract Timeline&rdquo; to reconstruct historical events from indexed documents.
          </p>
        </div>
      )}
    </div>
  )
}

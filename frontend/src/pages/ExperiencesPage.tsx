import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { History, FlaskConical, ExternalLink, AlertTriangle } from 'lucide-react'
import { api } from '../services/api'

export function ExperiencesPage() {
  const [scenario, setScenario] = useState('')
  const { data: recurring, isLoading } = useQuery({
    queryKey: ['recurring-mistakes'],
    queryFn: api.getRecurringMistakes,
  })

  const whatIfMutation = useMutation({
    mutationFn: (text: string) => api.runWhatIf(text),
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (scenario.trim().length < 5) return
    whatIfMutation.mutate(scenario.trim())
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-white">
          Related Experiences, Recurring Mistakes &amp; What-If Explorer
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          Identify repeated risk patterns across historical records and test hypothetical decisions against documented precedent.
        </p>
      </div>

      {/* What-If Explorer */}
      <div className="rounded-xl border border-slate-800 bg-navy-900 p-6 space-y-4">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-4 w-4 text-indigo-400" />
          <h3 className="text-sm font-semibold text-white">What-If Knowledge Exploration</h3>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-wrap gap-2">
          <input
            value={scenario}
            onChange={(e) => setScenario(e.target.value)}
            placeholder="e.g. What if we migrate billing to async Kafka without idempotency keys?"
            className="flex-1 min-w-[260px] rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={whatIfMutation.isPending || scenario.trim().length < 5}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {whatIfMutation.isPending ? 'Checking Precedent…' : 'Explore Precedent'}
          </button>
        </form>

        {whatIfMutation.data && (
          <div className="space-y-3 border-t border-slate-800 pt-4">
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200">
              {whatIfMutation.data.hypothetical_note}
            </div>
            {whatIfMutation.data.documented_risks.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-rose-300">Documented Precedents &amp; Risks</p>
                {whatIfMutation.data.documented_risks.map((r, i) => (
                  <div key={i} className="rounded-lg border border-slate-800 bg-navy-950/70 p-3 text-xs">
                    <Link to={`/documents/${r.document_id}`} className="inline-flex items-center gap-1 font-medium text-indigo-300 hover:underline">
                      {r.document_title} <ExternalLink className="h-3 w-3" />
                    </Link>
                    <p className="mt-1 text-slate-300">{r.excerpt}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Recurring Mistake Patterns */}
      <div className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
          <History className="h-4 w-4 text-rose-400" />
          Recurring Risk &amp; Mistake Patterns ({recurring?.patterns.length ?? 0})
        </h3>

        {isLoading ? (
          <p className="text-sm text-slate-400">Analyzing patterns…</p>
        ) : recurring && recurring.patterns.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {recurring.patterns.map((pat) => (
              <div key={pat.pattern} className="rounded-xl border border-slate-800 bg-navy-900 p-5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-medium text-rose-300 ring-1 ring-rose-500/30">
                  <AlertTriangle className="h-3 w-3" /> {pat.pattern}
                </span>
                <p className="mt-2 text-[11px] text-slate-400">{pat.distinction_note}</p>
                <ul className="mt-3 space-y-1.5">
                  {pat.documents.map((d) => (
                    <li key={d.id} className="text-xs">
                      <Link to={`/documents/${d.id}`} className="inline-flex items-center gap-1 text-indigo-300 hover:underline">
                        {d.title} <ExternalLink className="h-3 w-3" />
                      </Link>
                      <span className="ml-2 text-[10px] text-slate-500">{d.document_type.replace(/_/g, ' ')}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-slate-800 bg-navy-900 p-8 text-center text-xs text-slate-500">
            No repeated risk patterns detected across 2+ indexed documents yet.
          </div>
        )}
      </div>
    </div>
  )
}

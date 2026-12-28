import { useQuery } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { api } from '../services/api'

const CLASS_STYLE: Record<string, string> = {
  directly_documented_fact: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30',
  supported_synthesis: 'bg-sky-500/15 text-sky-300 ring-sky-500/30',
  unverified_assumption: 'bg-amber-500/15 text-amber-300 ring-amber-500/30',
  insufficient_evidence: 'bg-rose-500/15 text-rose-300 ring-rose-500/30',
}

export function EvidenceExplorerPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['evidence-audit'],
    queryFn: api.getEvidenceAudit,
  })

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-white">Evidence Explorer</h2>
        <p className="mt-1 text-sm text-slate-400">
          Audit generated answers by evidence backing, citation count, and grounding classification (no uncalibrated confidence percentages).
        </p>
      </div>

      {isLoading ? (
        <p className="text-sm text-slate-400">Loading evidence audit…</p>
      ) : data && data.items.length > 0 ? (
        <div className="space-y-3">
          {data.items.map((item) => (
            <div key={item.id} className="rounded-xl border border-slate-800 bg-navy-900 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ${CLASS_STYLE[item.classification] ?? CLASS_STYLE.unverified_assumption}`}>
                  {item.classification.replace(/_/g, ' ')}
                </span>
                <span className="text-[11px] text-slate-400">
                  {item.citation_count} citations · mode: {item.retrieval_mode ?? '—'}
                </span>
              </div>
              <p className="mt-3 whitespace-pre-wrap text-xs leading-relaxed text-slate-200">
                {item.content}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-navy-900 p-10 text-center">
          <ShieldCheck className="mx-auto mb-3 h-8 w-8 text-slate-600" />
          <p className="text-sm text-slate-300">No assistant responses audited yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Ask a question in &ldquo;Ask ECHO&rdquo; to populate evidence grounding records here.
          </p>
        </div>
      )}
    </div>
  )
}

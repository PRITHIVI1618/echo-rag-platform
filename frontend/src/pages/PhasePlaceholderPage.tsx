import { Layers } from 'lucide-react'

interface Props {
  title: string
  phase: string
  description: string
}

export function PhasePlaceholderPage({ title, phase, description }: Props) {
  return (
    <div className="rounded-xl border border-slate-800/80 bg-navy-900 p-8">
      <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-indigo-500/15 px-3 py-1 text-xs font-medium text-indigo-300 ring-1 ring-indigo-500/30">
        <Layers className="h-3.5 w-3.5" />
        Scheduled for {phase}
      </div>
      <h2 className="text-2xl font-semibold tracking-tight text-white">{title}</h2>
      <p className="mt-2 max-w-2xl text-sm text-slate-400">{description}</p>
      <p className="mt-4 text-xs text-slate-500">
        ECHO builds every module end-to-end with real persistence and zero mock data. Complete Phase 1 verification before implementing this milestone.
      </p>
    </div>
  )
}

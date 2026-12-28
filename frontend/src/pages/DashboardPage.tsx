import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  FileText,
  CheckCircle2,
  AlertTriangle,
  GitBranch,
  SearchX,
  History,
  Database,
  Cpu,
  Server,
} from 'lucide-react'
import { api } from '../services/api'

function StatusBadge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
        ok
          ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
          : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-emerald-400' : 'bg-amber-400'}`} />
      {label}
    </span>
  )
}

export function DashboardPage() {
  const { data: metrics, isLoading: metricsLoading, error: metricsError } = useQuery({
    queryKey: ['dashboard-metrics'],
    queryFn: api.dashboardMetrics,
  })
  const { data: health } = useQuery({
    queryKey: ['health'],
    queryFn: api.health,
  })

  const cards = [
    { label: 'Total Documents', value: metrics?.total_documents ?? 0, icon: FileText },
    { label: 'Indexed Documents', value: metrics?.indexed_documents ?? 0, icon: CheckCircle2 },
    { label: 'Historical Incidents', value: metrics?.historical_incidents ?? 0, icon: History },
    { label: 'Discovered Relationships', value: metrics?.discovered_relationships ?? 0, icon: GitBranch },
    { label: 'Unresolved Contradictions', value: metrics?.unresolved_contradictions ?? 0, icon: AlertTriangle },
    { label: 'Knowledge Gaps', value: metrics?.knowledge_gaps ?? 0, icon: SearchX },
  ]

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-white">Overview Dashboard</h2>
        <p className="mt-1 text-sm text-slate-400">
          Live institutional memory metrics backed directly by your organization database.
        </p>
      </div>

      {metricsError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          Failed to load dashboard metrics: {(metricsError as Error).message}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => {
          const Icon = card.icon
          return (
            <div
              key={card.label}
              className="rounded-xl border border-slate-800/80 bg-navy-900 p-5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-400">{card.label}</span>
                <Icon className="h-4 w-4 text-indigo-400" />
              </div>
              <p className="mt-3 text-3xl font-semibold text-white">
                {metricsLoading ? '—' : card.value}
              </p>
            </div>
          )
        })}
      </div>

      <div className="rounded-xl border border-slate-800/80 bg-navy-900 p-6">
        <h3 className="mb-4 text-sm font-semibold text-white">Infrastructure &amp; AI Services</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-lg border border-slate-800 bg-navy-950/60 p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-2 text-xs font-medium text-slate-300">
                <Database className="h-4 w-4 text-sky-400" /> Relational DB
              </span>
              <StatusBadge
                ok={health?.database.status === 'ok'}
                label={health?.database.status === 'ok' ? health.database.dialect ?? 'connected' : 'unavailable'}
              />
            </div>
            <p className="text-[11px] text-slate-400">SQLAlchemy 2.0 + Alembic migrations</p>
          </div>

          <div className="rounded-lg border border-slate-800 bg-navy-950/60 p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-2 text-xs font-medium text-slate-300">
                <Server className="h-4 w-4 text-indigo-400" /> Qdrant Vector DB
              </span>
              <StatusBadge
                ok={health?.qdrant.status === 'ok'}
                label={health?.qdrant.status === 'ok' ? health.qdrant.mode ?? 'ok' : 'unavailable'}
              />
            </div>
            <p className="text-[11px] text-slate-400">
              Collection: {health?.qdrant.collection ?? 'echo_chunks'}
              {health?.qdrant.points_count !== undefined ? ` · ${health.qdrant.points_count} vectors` : ''}
            </p>
          </div>

          <div className="rounded-lg border border-slate-800 bg-navy-950/60 p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-2 text-xs font-medium text-slate-300">
                <Cpu className="h-4 w-4 text-emerald-400" /> Groq Cloud LLM
              </span>
              <StatusBadge
                ok={Boolean(health?.llm.configured)}
                label={health?.llm.configured ? 'key configured' : 'key required'}
              />
            </div>
            <p className="text-[11px] text-slate-400">
              Model: {health?.llm.model ?? 'llama-3.3-70b-versatile'}
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800/80 bg-navy-900 p-6">
        <h3 className="mb-3 text-sm font-semibold text-white">Recent Documents</h3>
        {metrics && metrics.recent_documents.length > 0 ? (
          <ul className="divide-y divide-slate-800">
            {metrics.recent_documents.map((doc) => (
              <li key={doc.id} className="flex items-center justify-between py-2.5 text-sm">
                <Link to={`/documents/${doc.id}`} className="text-indigo-300 hover:text-indigo-200">
                  {doc.title}
                </Link>
                <span className="text-xs text-slate-400">{doc.status}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-400">
            No documents indexed yet. Head to{' '}
            <Link to="/repository" className="text-indigo-300 underline hover:text-indigo-200">
              Knowledge Repository
            </Link>{' '}
            to upload and index your first document.
          </p>
        )}
      </div>
    </div>
  )
}

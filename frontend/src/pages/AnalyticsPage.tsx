import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts'
import { BarChart3, Play, Activity, Coins, Clock, AlertCircle } from 'lucide-react'
import { api } from '../services/api'

export function AnalyticsPage() {
  const queryClient = useQueryClient()

  const { data: usage } = useQuery({
    queryKey: ['analytics-usage'],
    queryFn: api.getAnalyticsUsage,
  })

  const { data: runs } = useQuery({
    queryKey: ['evaluation-runs'],
    queryFn: api.getEvaluationRuns,
  })

  const evalMutation = useMutation({
    mutationFn: () => api.runEvaluation(3),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['evaluation-runs'] })
    },
  })

  // Group latest metrics per retrieval mode for chart comparison
  const chartData = useMemo(() => {
    const latestByMode = new Map<
      string,
      { mode: string; Recall: number; Precision: number; MRR: number; NDCG: number; latency: number }
    >()
    const items = runs?.items ?? []
    for (const r of items) {
      if (!latestByMode.has(r.retrieval_mode)) {
        latestByMode.set(r.retrieval_mode, {
          mode: r.retrieval_mode,
          Recall: r.metrics.recall_at_k,
          Precision: r.metrics.precision_at_k,
          MRR: r.metrics.mrr,
          NDCG: r.metrics.ndcg_at_k,
          latency: r.metrics.avg_latency_ms,
        })
      }
    }
    return ['dense', 'bm25', 'hybrid', 'hybrid_rerank']
      .map((m) => latestByMode.get(m))
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
  }, [runs])

  const kpis = [
    { label: 'LLM Calls', value: usage?.total_llm_calls ?? 0, icon: Activity },
    { label: 'Total Tokens', value: usage?.total_tokens ?? 0, icon: Coins },
    { label: 'Avg LLM Latency', value: `${usage?.avg_llm_latency_ms ?? 0} ms`, icon: Clock },
    { label: 'LLM Errors', value: usage?.error_count ?? 0, icon: AlertCircle },
  ]

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-white">Analytics &amp; Evaluation</h2>
          <p className="mt-1 text-sm text-slate-400">
            Real RAG retrieval metrics (Recall@3, Precision@3, MRR, NDCG@3) and Groq API usage tracked directly from persisted records.
          </p>
        </div>
        <button
          onClick={() => evalMutation.mutate()}
          disabled={evalMutation.isPending}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" />
          {evalMutation.isPending ? 'Running Benchmark…' : 'Run Retrieval Benchmark'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => {
          const Icon = k.icon
          return (
            <div key={k.label} className="rounded-xl border border-slate-800 bg-navy-900 p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400">{k.label}</span>
                <Icon className="h-4 w-4 text-indigo-400" />
              </div>
              <p className="mt-2 text-2xl font-semibold text-white">{k.value}</p>
            </div>
          )
        })}
      </div>

      <div className="rounded-xl border border-slate-800 bg-navy-900 p-6">
        <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-white">
          <BarChart3 className="h-4 w-4 text-indigo-400" />
          Retrieval Mode Comparison (Dense vs BM25 vs Hybrid vs Hybrid + Rerank)
        </h3>
        {chartData.length > 0 ? (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="mode" stroke="#94a3b8" fontSize={12} />
                <YAxis domain={[0, 1]} stroke="#94a3b8" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0d1424',
                    border: '1px solid #334155',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="Recall" fill="#6366f1" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Precision" fill="#38bdf8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="MRR" fill="#34d399" radius={[4, 4, 0, 0]} />
                <Bar dataKey="NDCG" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="py-10 text-center text-xs text-slate-500">
            No evaluation runs recorded yet. Upload the sample documents in Knowledge Repository and click &ldquo;Run Retrieval Benchmark&rdquo;.
          </p>
        )}
      </div>

      {runs && runs.items.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-800 bg-navy-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-navy-950/60 text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Run</th>
                <th className="px-4 py-3 font-medium">Mode</th>
                <th className="px-4 py-3 font-medium">Recall@K</th>
                <th className="px-4 py-3 font-medium">Precision@K</th>
                <th className="px-4 py-3 font-medium">MRR</th>
                <th className="px-4 py-3 font-medium">NDCG@K</th>
                <th className="px-4 py-3 font-medium">Avg Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {runs.items.slice(0, 12).map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5 text-slate-200">{r.run_name}</td>
                  <td className="px-4 py-2.5 text-indigo-300">{r.retrieval_mode}</td>
                  <td className="px-4 py-2.5 text-slate-200">{r.metrics.recall_at_k.toFixed(3)}</td>
                  <td className="px-4 py-2.5 text-slate-200">{r.metrics.precision_at_k.toFixed(3)}</td>
                  <td className="px-4 py-2.5 text-slate-200">{r.metrics.mrr.toFixed(3)}</td>
                  <td className="px-4 py-2.5 text-slate-200">{r.metrics.ndcg_at_k.toFixed(3)}</td>
                  <td className="px-4 py-2.5 text-slate-400">{r.metrics.avg_latency_ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

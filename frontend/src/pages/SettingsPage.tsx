import React, { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Database,
  Server,
  Cpu,
  Layers,
  CheckCircle2,
  AlertCircle,
  Save,
  Building2,
} from 'lucide-react'
import { api } from '../services/api'
import { useAuth } from '../hooks/useAuth'
import type { RetrievalMode } from '../types/api'

function Pill({ ok, text }: { ok: boolean; text: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ${
        ok
          ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
          : 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
      }`}
    >
      {ok ? <CheckCircle2 className="h-3 w-3" /> : <AlertCircle className="h-3 w-3" />}
      {text}
    </span>
  )
}

export function SettingsPage() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const { data: health } = useQuery({
    queryKey: ['health'],
    queryFn: api.health,
  })
  const { data: settings, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
  })

  const [mode, setMode] = useState<RetrievalMode>('hybrid')
  const [topK, setTopK] = useState(6)
  const [chunkSize, setChunkSize] = useState(750)
  const [chunkOverlap, setChunkOverlap] = useState(120)
  const [rerankerEnabled, setRerankerEnabled] = useState(false)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    if (settings) {
      setMode(settings.default_retrieval_mode)
      setTopK(settings.default_top_k)
      setChunkSize(settings.chunk_size)
      setChunkOverlap(settings.chunk_overlap)
      setRerankerEnabled(settings.reranker_enabled)
    }
  }, [settings])

  const saveMutation = useMutation({
    mutationFn: () =>
      api.updateSettings({
        default_retrieval_mode: mode,
        default_top_k: topK,
        chunk_size: chunkSize,
        chunk_overlap: chunkOverlap,
        reranker_enabled: rerankerEnabled,
      }),
    onSuccess: () => {
      setErrorMsg(null)
      setSavedMsg('Settings saved to your organization workspace.')
      queryClient.invalidateQueries({ queryKey: ['settings'] })
      setTimeout(() => setSavedMsg(null), 3500)
    },
    onError: (err: Error) => {
      setSavedMsg(null)
      setErrorMsg(err.message)
    },
  })

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault()
    saveMutation.mutate()
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-white">Settings</h2>
        <p className="mt-1 text-sm text-slate-400">
          Manage retrieval defaults, chunking preferences, and monitor connected AI services. API keys stay strictly server-side.
        </p>
      </div>

      {/* Workspace Card */}
      <div className="rounded-xl border border-slate-800/80 bg-navy-900 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                {settings?.organization_name ?? user?.organization_name ?? 'Workspace'}
              </h3>
              <p className="text-xs text-slate-400">
                {user?.full_name} · {user?.email} · role: {user?.role}
              </p>
            </div>
          </div>
          <span className="rounded-full bg-slate-800 px-3 py-1 text-[11px] text-slate-300">
            Org ID isolated
          </span>
        </div>
      </div>

      {/* Live Infrastructure Cards */}
      <div>
        <h3 className="mb-3 text-sm font-semibold text-white">System Health</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-800/80 bg-navy-900 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Database className="h-4 w-4 text-sky-400" /> Database
              </span>
              <Pill ok={health?.database.status === 'ok'} text={health?.database.status === 'ok' ? 'Connected' : 'Error'} />
            </div>
            <p className="text-[11px] text-slate-400">
              Engine: {health?.database.dialect ?? 'node:sqlite'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-navy-900 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Server className="h-4 w-4 text-indigo-400" /> Vector Store
              </span>
              <Pill ok={health?.qdrant.status === 'ok'} text={health?.qdrant.mode ?? 'offline'} />
            </div>
            <p className="text-[11px] text-slate-400">
              {health?.qdrant.points_count ?? 0} vectors · {health?.qdrant.vector_size ?? 384}-dim
            </p>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-navy-900 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Layers className="h-4 w-4 text-purple-400" /> Embeddings
              </span>
              <Pill ok={Boolean(health?.embeddings.loaded)} text={health?.embeddings.loaded ? 'Loaded' : 'Standby'} />
            </div>
            <p className="truncate text-[11px] text-slate-400" title={health?.embeddings.model}>
              {health?.embeddings.model ?? 'BAAI/bge-small-en-v1.5'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-navy-900 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Cpu className="h-4 w-4 text-emerald-400" /> Groq LLM
              </span>
              <Pill ok={Boolean(health?.llm.configured)} text={health?.llm.configured ? 'Ready' : 'Key missing'} />
            </div>
            <p className="truncate text-[11px] text-slate-400" title={health?.llm.model}>
              {health?.llm.model ?? 'openai/gpt-oss-120b'}
            </p>
          </div>
        </div>
      </div>

      {/* Editable Retrieval & Chunking Defaults */}
      <form onSubmit={handleSave} className="rounded-xl border border-slate-800/80 bg-navy-900 p-6 space-y-5">
        <div>
          <h3 className="text-sm font-semibold text-white">Retrieval &amp; Ingestion Defaults</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Stored per organization in the database. Chunking changes apply to newly uploaded or reindexed documents.
          </p>
        </div>

        {isLoading ? (
          <p className="text-xs text-slate-400">Loading saved preferences…</p>
        ) : (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs text-slate-300">Default retrieval mode</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as RetrievalMode)}
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-xs text-white"
              >
                <option value="hybrid">Hybrid (RRF — Dense + BM25)</option>
                <option value="dense">Dense Semantic (Vector only)</option>
                <option value="bm25">Keyword (BM25 only)</option>
                <option value="hybrid_rerank">Hybrid + Cross-Encoder Rerank</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs text-slate-300">
                Default Top-K passages ({topK})
              </label>
              <input
                type="range"
                min={1}
                max={20}
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
                className="w-full accent-indigo-500"
              />
              <div className="mt-1 flex justify-between text-[10px] text-slate-500">
                <span>1 (focused)</span>
                <span>20 (broad)</span>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs text-slate-300">Chunk size (characters)</label>
              <input
                type="number"
                min={300}
                max={2000}
                step={50}
                value={chunkSize}
                onChange={(e) => setChunkSize(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs text-slate-300">Chunk overlap (characters)</label>
              <input
                type="number"
                min={0}
                max={500}
                step={20}
                value={chunkOverlap}
                onChange={(e) => setChunkOverlap(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
              />
            </div>

            <div className="md:col-span-2 flex items-center justify-between rounded-lg border border-slate-800 bg-navy-950/60 px-4 py-3">
              <div>
                <p className="text-xs font-medium text-slate-200">
                  Cross-Encoder Reranking ({settings?.reranker_model ?? 'BAAI/bge-reranker-base'})
                </p>
                <p className="text-[11px] text-slate-400">
                  Improves ranking precision on complex queries but adds CPU latency. Requires `RERANKER_ENABLED=true` on the ML sidecar to execute live.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRerankerEnabled((v) => !v)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  rerankerEnabled ? 'bg-indigo-600' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform ${
                    rerankerEnabled ? 'left-5' : 'left-0.5'
                  }`}
                />
              </button>
            </div>
          </div>
        )}

        {savedMsg && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            {savedMsg}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saveMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saveMutation.isPending ? 'Saving…' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  )
}

import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  type Node,
  type Edge,
  MarkerType,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { GitBranch, RefreshCw, CheckCircle2, XCircle, ExternalLink } from 'lucide-react'
import { api } from '../services/api'
import type { GraphEdgeData, GraphNodeData } from '../types/api'

const ENTITY_COLORS: Record<string, { bg: string; border: string; text: string }> = {
  project: { bg: '#1e1b4b', border: '#6366f1', text: '#e0e7ff' },
  incident: { bg: '#4c0519', border: '#f43f5e', text: '#ffe4e6' },
  decision: { bg: '#451a03', border: '#f59e0b', text: '#fef3c7' },
  technology: { bg: '#082f49', border: '#38bdf8', text: '#e0f2fe' },
  policy: { bg: '#052e16', border: '#22c55e', text: '#dcfce7' },
  outcome: { bg: '#3b0764', border: '#c084fc', text: '#f3e8ff' },
}

export function KnowledgeGraphPage() {
  const queryClient = useQueryClient()
  const [entityFilter, setEntityFilter] = useState('')
  const [relFilter, setRelFilter] = useState('')
  const [selectedNode, setSelectedNode] = useState<GraphNodeData | null>(null)
  const [selectedEdge, setSelectedEdge] = useState<GraphEdgeData | null>(null)

  const { data: graph, isLoading } = useQuery({
    queryKey: ['graph', entityFilter, relFilter],
    queryFn: () =>
      api.getGraph({
        entity_type: entityFilter || undefined,
        relationship_type: relFilter || undefined,
      }),
  })

  const extractAllMutation = useMutation({
    mutationFn: api.extractGraphAll,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['graph'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
    },
  })

  const verifyMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'verified' | 'rejected' | 'unverified' }) =>
      api.updateRelationshipStatus(id, status),
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['graph'] })
      if (selectedEdge && selectedEdge.id === vars.id) {
        setSelectedEdge({ ...selectedEdge, verification_status: vars.status })
      }
    },
  })

  const { rfNodes, rfEdges } = useMemo(() => {
    const rawNodes = graph?.nodes ?? []
    const rawEdges = graph?.edges ?? []

    // Deterministic layered radial layout
    const cols = Math.max(3, Math.ceil(Math.sqrt(rawNodes.length)))
    const nodes: Node[] = rawNodes.map((n, idx) => {
      const style = ENTITY_COLORS[n.entity_type] ?? ENTITY_COLORS.project
      const row = Math.floor(idx / cols)
      const col = idx % cols
      return {
        id: n.id,
        position: { x: col * 240 + (row % 2 === 1 ? 60 : 0), y: row * 120 },
        data: { label: `${n.label}\n(${n.entity_type})` },
        style: {
          background: style.bg,
          border: `1px solid ${style.border}`,
          color: style.text,
          borderRadius: 10,
          padding: '8px 12px',
          fontSize: 12,
          whiteSpace: 'pre-line',
          textAlign: 'center',
          minWidth: 150,
        },
      }
    })

    const edges: Edge[] = rawEdges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      label: e.relationship_type.replace(/_/g, ' '),
      animated: e.verification_status === 'verified',
      markerEnd: { type: MarkerType.ArrowClosed, color: '#818cf8' },
      style: {
        stroke:
          e.verification_status === 'verified'
            ? '#34d399'
            : e.verification_status === 'rejected'
            ? '#f43f5e'
            : '#64748b',
        strokeWidth: e.verification_status === 'verified' ? 2 : 1.5,
      },
      labelStyle: { fill: '#cbd5e1', fontSize: 10 },
      labelBgStyle: { fill: '#0d1424', fillOpacity: 0.9 },
    }))

    return { rfNodes: nodes, rfEdges: edges }
  }, [graph])

  const connectedEdges = useMemo(() => {
    if (!selectedNode || !graph) return []
    return graph.edges.filter((e) => e.source === selectedNode.id || e.target === selectedNode.id)
  }, [selectedNode, graph])

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-white">Knowledge Graph</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Interactive evidence-grounded relationships between projects, incidents, decisions, technologies, and outcomes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-navy-900 px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="">All entities</option>
            <option value="project">project</option>
            <option value="incident">incident</option>
            <option value="decision">decision</option>
            <option value="technology">technology</option>
            <option value="policy">policy</option>
            <option value="outcome">outcome</option>
          </select>
          <select
            value={relFilter}
            onChange={(e) => setRelFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-navy-900 px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="">All relationships</option>
            <option value="references">references</option>
            <option value="uses_or_mentions">uses / mentions</option>
            <option value="involved_in_failure">involved in failure</option>
            <option value="rejected_approach">rejected approach</option>
            <option value="proposes">proposes</option>
            <option value="resulted_in">resulted in</option>
            <option value="caused_or_reported">caused / reported</option>
          </select>
          <button
            onClick={() => extractAllMutation.mutate()}
            disabled={extractAllMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${extractAllMutation.isPending ? 'animate-spin' : ''}`} />
            {extractAllMutation.isPending ? 'Extracting…' : 'Extract All Documents'}
          </button>
        </div>
      </div>

      <div className="flex flex-1 gap-4 overflow-hidden">
        {/* Canvas */}
        <div className="flex-1 overflow-hidden rounded-xl border border-slate-800 bg-navy-950">
          {isLoading ? (
            <div className="flex h-full items-center justify-center text-sm text-slate-400">
              Loading graph…
            </div>
          ) : rfNodes.length > 0 ? (
            <ReactFlow
              nodes={rfNodes}
              edges={rfEdges}
              fitView
              onNodeClick={(_, node) => {
                const match = graph?.nodes.find((n) => n.id === node.id) ?? null
                setSelectedNode(match)
                setSelectedEdge(null)
              }}
              onEdgeClick={(_, edge) => {
                const match = graph?.edges.find((e) => e.id === edge.id) ?? null
                setSelectedEdge(match)
                setSelectedNode(null)
              }}
            >
              <Background color="#1e293b" gap={20} />
              <Controls />
              <MiniMap style={{ background: '#0d1424' }} nodeColor="#6366f1" />
            </ReactFlow>
          ) : (
            <div className="flex h-full flex-col items-center justify-center text-center p-6">
              <GitBranch className="mb-3 h-10 w-10 text-slate-600" />
              <p className="text-sm text-slate-300">No graph relationships extracted yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Upload documents in Knowledge Repository, then click &ldquo;Extract All Documents&rdquo;.
              </p>
            </div>
          )}
        </div>

        {/* Right Inspector */}
        <div className="flex w-80 shrink-0 flex-col overflow-y-auto rounded-xl border border-slate-800 bg-navy-900 p-4">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Inspector ({graph?.stats.node_count ?? 0} nodes · {graph?.stats.edge_count ?? 0} edges)
          </h3>

          {selectedEdge ? (
            <div className="space-y-3 text-xs">
              <div>
                <p className="text-[11px] text-slate-400">Relationship</p>
                <p className="font-semibold text-indigo-300">
                  {selectedEdge.relationship_type.replace(/_/g, ' ')}
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  Status: <strong className="text-white">{selectedEdge.verification_status}</strong>
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-navy-950 p-3">
                <p className="mb-1 text-[10px] text-slate-400">Supporting Evidence</p>
                <p className="whitespace-pre-wrap text-slate-300">{selectedEdge.supporting_evidence}</p>
              </div>
              <Link
                to={`/documents/${selectedEdge.source_document_id}`}
                className="inline-flex items-center gap-1.5 text-indigo-300 hover:underline"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {selectedEdge.source_document_title}
              </Link>
              <div className="flex gap-2 pt-2">
                <button
                  onClick={() => verifyMutation.mutate({ id: selectedEdge.id, status: 'verified' })}
                  className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-500/15 py-1.5 text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Verify
                </button>
                <button
                  onClick={() => verifyMutation.mutate({ id: selectedEdge.id, status: 'rejected' })}
                  className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-rose-500/15 py-1.5 text-rose-300 ring-1 ring-rose-500/30 hover:bg-rose-500/25"
                >
                  <XCircle className="h-3.5 w-3.5" /> Reject
                </button>
              </div>
            </div>
          ) : selectedNode ? (
            <div className="space-y-3 text-xs">
              <div>
                <p className="text-[11px] text-slate-400">{selectedNode.entity_type}</p>
                <p className="text-sm font-semibold text-white">{selectedNode.label}</p>
              </div>
              <p className="text-[11px] text-slate-400">
                Connected relationships ({connectedEdges.length}):
              </p>
              <div className="space-y-2">
                {connectedEdges.map((e) => (
                  <button
                    key={e.id}
                    onClick={() => {
                      setSelectedEdge(e)
                      setSelectedNode(null)
                    }}
                    className="w-full rounded-lg border border-slate-800 bg-navy-950 p-2.5 text-left hover:border-indigo-500/50"
                  >
                    <p className="font-medium text-indigo-300">{e.relationship_type.replace(/_/g, ' ')}</p>
                    <p className="mt-0.5 truncate text-[10px] text-slate-400">
                      Source: {e.source_document_title}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Click any node or edge in the graph to inspect supporting evidence, open the source document, or verify/reject a relationship.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

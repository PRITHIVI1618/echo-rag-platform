import { NavLink, Outlet } from 'react-router-dom'
import {
  LayoutDashboard,
  FolderOpen,
  MessageSquareText,
  Sparkles,
  History,
  GitBranch,
  Clock,
  AlertTriangle,
  SearchX,
  ShieldCheck,
  BarChart3,
  Settings,
  LogOut,
} from 'lucide-react'
import { useAuth } from '../hooks/useAuth'

const navItems = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/repository', label: 'Knowledge Repository', icon: FolderOpen },
  { to: '/ask', label: 'Ask ECHO', icon: MessageSquareText },
  { to: '/discoveries', label: 'Proactive Discoveries', icon: Sparkles },
  { to: '/experiences', label: 'Related Experiences', icon: History },
  { to: '/graph', label: 'Knowledge Graph', icon: GitBranch },
  { to: '/timeline', label: 'Institutional Timeline', icon: Clock },
  { to: '/contradictions', label: 'Contradictions', icon: AlertTriangle },
  { to: '/gaps', label: 'Knowledge Gaps', icon: SearchX },
  { to: '/evidence', label: 'Evidence Explorer', icon: ShieldCheck },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/settings', label: 'Settings', icon: Settings },
]

export function AppLayout() {
  const { user, logout } = useAuth()

  return (
    <div className="flex min-h-screen bg-navy-950 text-slate-100">
      <aside className="flex w-64 flex-col border-r border-slate-800/80 bg-navy-900">
        <div className="border-b border-slate-800/80 px-5 py-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/30">
              <GitBranch className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-wider text-white">ECHO</h1>
              <p className="text-[11px] text-slate-400">Institutional Memory</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-indigo-500/15 text-indigo-200 ring-1 ring-indigo-500/30'
                      : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            )
          })}
        </nav>

        <div className="border-t border-slate-800/80 p-4">
          <div className="mb-3">
            <p className="truncate text-xs font-medium text-slate-200">{user?.full_name}</p>
            <p className="truncate text-[11px] text-slate-400">
              {user?.organization_name ?? 'Organization'} · {user?.role}
            </p>
          </div>
          <button
            onClick={logout}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700/80 bg-slate-800/40 px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-8">
        <div className="mx-auto max-w-6xl">
          <Outlet />
        </div>
      </main>
    </div>
  )
}

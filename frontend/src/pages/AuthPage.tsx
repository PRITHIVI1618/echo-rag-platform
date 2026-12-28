import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { GitBranch } from 'lucide-react'
import { useAuth } from '../hooks/useAuth'

export function AuthPage() {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [orgName, setOrgName] = useState('')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const { login, register } = useAuth()
  const navigate = useNavigate()

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      if (mode === 'login') {
        await login(email, password)
      } else {
        await register(orgName, fullName, email, password)
      }
      navigate('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-navy-950 p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-navy-900 p-8 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/30">
            <GitBranch className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-wide text-white">ECHO</h1>
            <p className="text-xs text-slate-400">
              Enterprise Context &amp; Historical Observations
            </p>
          </div>
        </div>

        <div className="mb-6 grid grid-cols-2 gap-1 rounded-lg bg-navy-950 p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login')
              setError(null)
            }}
            className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
              mode === 'login' ? 'bg-indigo-500/20 text-indigo-200' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register')
              setError(null)
            }}
            className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
              mode === 'register' ? 'bg-indigo-500/20 text-indigo-200' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Create workspace
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <>
              <div>
                <label className="mb-1 block text-xs text-slate-300">Organization name</label>
                <input
                  required
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                  placeholder="Acme Engineering"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">Full name</label>
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                  placeholder="Ada Lovelace"
                />
              </div>
            </>
          )}

          <div>
            <label className="mb-1 block text-xs text-slate-300">Email</label>
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
              placeholder="name@company.com"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-300">Password</label>
            <input
              required
              type="password"
              minLength={mode === 'register' ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
              placeholder="••••••••"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-500 disabled:opacity-50"
          >
            {submitting
              ? 'Please wait…'
              : mode === 'login'
              ? 'Sign in to ECHO'
              : 'Create organization & sign in'}
          </button>
        </form>
      </div>
    </div>
  )
}

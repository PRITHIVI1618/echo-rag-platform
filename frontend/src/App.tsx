import React from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider, useAuth } from './hooks/useAuth'
import { AppLayout } from './layouts/AppLayout'
import { AuthPage } from './pages/AuthPage'
import { DashboardPage } from './pages/DashboardPage'
import { RepositoryPage } from './pages/RepositoryPage'
import { DocumentDetailPage } from './pages/DocumentDetailPage'
import { AskEchoPage } from './pages/AskEchoPage'
import { ProactiveDiscoveriesPage } from './pages/ProactiveDiscoveriesPage'
import { KnowledgeGraphPage } from './pages/KnowledgeGraphPage'
import { TimelinePage } from './pages/TimelinePage'
import { ContradictionsPage } from './pages/ContradictionsPage'
import { KnowledgeGapsPage } from './pages/KnowledgeGapsPage'
import { EvidenceExplorerPage } from './pages/EvidenceExplorerPage'
import { ExperiencesPage } from './pages/ExperiencesPage'
import { AnalyticsPage } from './pages/AnalyticsPage'
import { SettingsPage } from './pages/SettingsPage'

const queryClient = new QueryClient()

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-navy-950 text-sm text-slate-400">
        Loading ECHO workspace…
      </div>
    )
  }
  if (!user) return <Navigate to="/login" replace />
  return <>{children}</>
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<AuthPage />} />
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <AppLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<DashboardPage />} />
              <Route path="repository" element={<RepositoryPage />} />
              <Route path="documents/:id" element={<DocumentDetailPage />} />
              <Route path="ask" element={<AskEchoPage />} />
              <Route path="discoveries" element={<ProactiveDiscoveriesPage />} />
              <Route path="experiences" element={<ExperiencesPage />} />
              <Route path="graph" element={<KnowledgeGraphPage />} />
              <Route path="timeline" element={<TimelinePage />} />
              <Route path="contradictions" element={<ContradictionsPage />} />
              <Route path="gaps" element={<KnowledgeGapsPage />} />
              <Route path="evidence" element={<EvidenceExplorerPage />} />
              <Route path="analytics" element={<AnalyticsPage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  )
}

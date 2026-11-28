import { usePipeline } from './hooks/usePipeline.ts'
import { RepoForm } from './components/RepoForm.tsx'
import { PipelineProgress } from './components/PipelineProgress.tsx'
import { ErrorBanner } from './components/ErrorBanner.tsx'
import { KitPanel } from './components/KitPanel.tsx'
import { CertificatePanel } from './components/CertificatePanel.tsx'
import './App.css'

function App() {
  const { status, stage, rateLimit, result, error, run, dismissError } = usePipeline()

  return (
    <div className="page">
      <header className="hero">
        <p className="eyebrow">Kiroween · Resurrection</p>
        <h1>
          <span aria-hidden="true">🪦</span> Lazarus
        </h1>
        <p className="lede">
          Old Python repos don't die — the world moves on without them. Paste a dead GitHub repo and Lazarus
          travels back to the day it last breathed, picks the Python and every package version that existed
          then, and hands you a Dockerfile that brings it back.
        </p>
        <p className="muted small">Python repositories only, for now. Public repos work without a token.</p>
      </header>

      <main className="stack">
        <RepoForm
          disabled={status === 'running'}
          showToken={error?.kind === 'GithubRateLimitError'}
          onSubmit={run}
        />
        {error && <ErrorBanner error={error} onDismiss={dismissError} />}
        <PipelineProgress status={status} stage={stage} rateLimit={rateLimit} />
        {result && (
          <div className="results">
            <CertificatePanel
              certificate={result.certificate}
              meta={result.meta}
              pythonVersion={result.pythonVersion}
              packageCount={result.resolvedCount}
            />
            <KitPanel kit={result.kit} repoName={result.meta.repo} />
          </div>
        )}
      </main>

      <footer className="foot muted small">
        Runs entirely in your browser against the public GitHub and PyPI APIs. Built with Kiro spec-driven
        development. MIT licensed.
      </footer>
    </div>
  )
}

export default App

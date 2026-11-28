import type { PipelineError } from '../hooks/usePipeline.ts'

function explain(err: PipelineError): string {
  switch (err.kind) {
    case 'GithubNotFoundError':
      return 'That repository could not be found. Check the URL — private repositories need a token.'
    case 'GithubRateLimitError':
      return `GitHub's rate limit was reached${err.resetTime ? ` (resets ${new Date(err.resetTime).toLocaleTimeString()})` : ''}. Add a token below to continue.`
    case 'ValidationError':
      return err.message
    case 'ParseError':
      return err.message
    default:
      return err.message || 'Something went wrong.'
  }
}

export function ErrorBanner({ error, onDismiss }: { error: PipelineError; onDismiss: () => void }) {
  return (
    <div className="banner error" role="alert" aria-live="assertive">
      <p>
        <strong>The ritual failed.</strong> {explain(error)}
      </p>
      <button className="btn ghost" type="button" onClick={onDismiss} aria-label="Dismiss error">
        ✕
      </button>
    </div>
  )
}

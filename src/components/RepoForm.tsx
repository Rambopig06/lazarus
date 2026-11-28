import { useId, useState, type FormEvent } from 'react'
import { parseGithubUrl } from '../lib/githubClient.ts'
import type { RepoInput } from '../lib/types.ts'
import { TokenField } from './TokenField.tsx'

const EXAMPLES = [
  { label: 'robobrowser (died 2015)', url: 'https://github.com/jmcarp/robobrowser' },
  { label: 'records @ 2019', url: 'https://github.com/kennethreitz/records', date: '2019-06-01' },
]

interface Props {
  disabled: boolean
  showToken: boolean
  onSubmit: (input: RepoInput) => void
}

export function RepoForm({ disabled, showToken, onSubmit }: Props) {
  const [url, setUrl] = useState('')
  const [ref, setRef] = useState('')
  const [overrideDate, setOverrideDate] = useState('')
  const [token, setToken] = useState('')
  const [urlError, setUrlError] = useState<string | null>(null)
  const ids = { url: useId(), ref: useId(), date: useId(), err: useId() }

  function submit(e: FormEvent) {
    e.preventDefault()
    try {
      parseGithubUrl(url.trim())
    } catch {
      setUrlError('Enter a GitHub repository URL like https://github.com/owner/repo')
      return
    }
    setUrlError(null)
    onSubmit({
      url: url.trim(),
      ref: ref.trim() || undefined,
      overrideDate: overrideDate || undefined,
      token: token.trim() || undefined,
    })
  }

  return (
    <form className="card form" onSubmit={submit} noValidate>
      <label htmlFor={ids.url} className="label">
        Dead repository
      </label>
      <div className="row">
        <input
          id={ids.url}
          className="input grow"
          type="url"
          placeholder="https://github.com/owner/repo"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={urlError ? true : undefined}
          aria-describedby={urlError ? ids.err : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <button className="btn primary" type="submit" disabled={disabled}>
          {disabled ? 'Raising…' : 'Raise it'}
        </button>
      </div>
      {urlError && (
        <p id={ids.err} className="field-error">
          {urlError}
        </p>
      )}

      <div className="examples">
        <span className="muted">Try:</span>
        {EXAMPLES.map((ex) => (
          <button
            key={ex.url}
            type="button"
            className="chip"
            onClick={() => {
              setUrl(ex.url)
              setOverrideDate(ex.date ?? '')
              setUrlError(null)
            }}
          >
            {ex.label}
          </button>
        ))}
      </div>

      <details className="advanced">
        <summary>Advanced</summary>
        <div className="grid2">
          <div>
            <label htmlFor={ids.ref} className="label small">
              Branch, tag or commit (optional)
            </label>
            <input id={ids.ref} className="input" value={ref} onChange={(e) => setRef(e.target.value)} />
          </div>
          <div>
            <label htmlFor={ids.date} className="label small">
              Time of death override (optional)
            </label>
            <input
              id={ids.date}
              className="input"
              type="date"
              value={overrideDate}
              onChange={(e) => setOverrideDate(e.target.value)}
            />
          </div>
        </div>
        <TokenField value={token} onChange={setToken} />
      </details>
      {showToken && (
        <div className="token-prompt">
          <p>GitHub's anonymous limit is 60 requests an hour. Add a token to keep going:</p>
          <TokenField value={token} onChange={setToken} />
        </div>
      )}
    </form>
  )
}

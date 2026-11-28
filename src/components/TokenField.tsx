import { useEffect, useId } from 'react'

const KEY = 'lazarus_github_token'

/** GitHub token input. Stored only in sessionStorage (cleared when the tab closes), never localStorage. */
export function TokenField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const id = useId()

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(KEY)
      if (saved && !value) onChange(saved)
    } catch {
      /* storage unavailable */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function update(v: string) {
    onChange(v)
    try {
      if (v) sessionStorage.setItem(KEY, v)
      else sessionStorage.removeItem(KEY)
    } catch {
      /* storage unavailable */
    }
  }

  return (
    <div className="token">
      <label htmlFor={id} className="label small">
        GitHub token (optional, kept in this tab only)
      </label>
      <input
        id={id}
        className="input"
        type="password"
        autoComplete="off"
        placeholder="ghp_…"
        value={value}
        onChange={(e) => update(e.target.value)}
      />
    </div>
  )
}

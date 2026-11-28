import { useRef, useState, type KeyboardEvent } from 'react'
import JSZip from 'jszip'
import type { ResurrectionKit } from '../lib/types.ts'

const TABS = [
  { id: 'dockerfile', label: 'Dockerfile', file: 'Dockerfile', key: 'dockerfile' },
  { id: 'lock', label: 'requirements.lock.txt', file: 'requirements.lock.txt', key: 'lockfile' },
  { id: 'md', label: 'RESURRECTION.md', file: 'RESURRECTION.md', key: 'resurrectionMd' },
] as const

export function kitZip(kit: ResurrectionKit): JSZip {
  const zip = new JSZip()
  zip.file('Dockerfile', kit.dockerfile)
  zip.file('requirements.in', kit.requirementsIn)
  zip.file('requirements.lock.txt', kit.lockfile)
  zip.file('RESURRECTION.md', kit.resurrectionMd)
  return zip
}

export function buildKitZip(kit: ResurrectionKit): Promise<Blob> {
  return kitZip(kit).generateAsync({ type: 'blob' })
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="btn ghost small"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch {
          /* clipboard blocked */
        }
      }}
      aria-label={`Copy ${label}`}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

export function KitPanel({ kit, repoName }: { kit: ResurrectionKit; repoName: string }) {
  const [active, setActive] = useState(0)
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])

  function onKey(e: KeyboardEvent) {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!dir) return
    e.preventDefault()
    const next = (active + dir + TABS.length) % TABS.length
    setActive(next)
    tabRefs.current[next]?.focus()
  }

  async function download() {
    const blob = await buildKitZip(kit)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${repoName}-resurrection-kit.zip`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  const tab = TABS[active]!
  const content = kit[tab.key]

  return (
    <section className="card kit" aria-labelledby="kit-title">
      <div className="panel-head">
        <h2 id="kit-title">Resurrection kit</h2>
        <button type="button" className="btn primary small" onClick={download}>
          Download .zip
        </button>
      </div>
      <p className="muted small">
        Strategy: <strong>{kit.dockerfileStrategy === 'two-stage' ? 'two-stage, date-locked with uv' : 'single-stage fallback (pip)'}</strong>
      </p>
      <div role="tablist" aria-label="Kit files" className="tabs" onKeyDown={onKey}>
        {TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[i] = el
            }}
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={i === active}
            aria-controls={`panel-${t.id}`}
            tabIndex={i === active ? 0 : -1}
            className="tab"
            type="button"
            onClick={() => setActive(i)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab.id}`} aria-labelledby={`tab-${tab.id}`} className="code-wrap">
        <CopyButton text={content} label={tab.file} />
        <pre className="code" tabIndex={0}>
          <code>{content}</code>
        </pre>
      </div>
      <div className="oneliner">
        <span className="muted small">Or without Docker:</span>
        <code>{kit.uvOneLiner}</code>
        <CopyButton text={kit.uvOneLiner} label="one-liner" />
      </div>
    </section>
  )
}

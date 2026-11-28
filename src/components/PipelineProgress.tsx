import type { PipelineStatus } from '../hooks/usePipeline.ts'

export const STAGES = [
  { n: 1, title: 'Time of death', hint: 'last commit date' },
  { n: 2, title: 'Relics', hint: 'dependency files & imports' },
  { n: 3, title: 'Time travel', hint: 'PyPI as it was that day' },
  { n: 4, title: 'Resurrection kit', hint: 'Dockerfile + lock' },
  { n: 5, title: 'Death certificate', hint: 'what still might break' },
] as const

interface Props {
  status: PipelineStatus
  stage: number
  rateLimit: number | null
}

export function PipelineProgress({ status, stage, rateLimit }: Props) {
  if (status === 'idle') return null
  return (
    <section className="card progress" aria-label="Pipeline progress">
      <ol className="stages">
        {STAGES.map((s) => {
          const state =
            status === 'done' || s.n < stage
              ? 'done'
              : s.n === stage && status === 'running'
                ? 'active'
                : s.n === stage && status === 'error'
                  ? 'failed'
                  : 'pending'
          return (
            <li key={s.n} className={`stage ${state}`} aria-label={`Stage ${s.n}, ${s.title}: ${state}`}>
              <span className="dot" aria-hidden="true">
                {state === 'done' ? '✓' : state === 'failed' ? '✕' : s.n}
              </span>
              <span className="stage-text">
                <strong>{s.title}</strong>
                <span className="muted small">{s.hint}</span>
              </span>
            </li>
          )
        })}
      </ol>
      {rateLimit !== null && (
        <p className="muted small rate" aria-live="polite">
          GitHub requests left this hour: <strong>{rateLimit}</strong>
        </p>
      )}
    </section>
  )
}

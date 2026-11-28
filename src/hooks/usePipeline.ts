import { useCallback, useRef, useState } from 'react'
import { runPipeline, type PipelineResult, type PipelineStage } from '../lib/pipeline.ts'
import type { RepoInput } from '../lib/types.ts'

export type PipelineStatus = 'idle' | 'running' | 'done' | 'error'

export interface PipelineError {
  kind: string
  message: string
  resetTime?: string
}

export function toPipelineError(e: unknown): PipelineError {
  if (e && typeof e === 'object' && 'kind' in e) {
    const err = e as { kind: string; message?: string; resetTime?: string; filename?: string; detail?: string; name?: string }
    const message =
      err.message ??
      (err.kind === 'ParseError' ? `Could not parse ${err.filename}: ${err.detail}` : undefined) ??
      (err.name ? `${err.kind}: ${err.name}` : err.kind)
    return { kind: err.kind, message, resetTime: err.resetTime }
  }
  if (e instanceof Error) return { kind: 'Error', message: e.message }
  return { kind: 'Error', message: String(e) }
}

export function usePipeline(fetchFn: typeof fetch = globalThis.fetch.bind(globalThis)) {
  const [status, setStatus] = useState<PipelineStatus>('idle')
  const [stage, setStage] = useState<PipelineStage | 0>(0)
  const [rateLimit, setRateLimit] = useState<number | null>(null)
  const [result, setResult] = useState<PipelineResult | null>(null)
  const [error, setError] = useState<PipelineError | null>(null)
  const runId = useRef(0)

  const run = useCallback(
    async (input: RepoInput) => {
      const id = ++runId.current
      setStatus('running')
      setStage(0)
      setResult(null)
      setError(null)
      try {
        const res = await runPipeline(input, fetchFn, (s, rl) => {
          if (id !== runId.current) return
          setStage(s)
          if (rl !== null) setRateLimit(rl)
        })
        if (id !== runId.current) return
        setResult(res)
        if (res.rateLimitRemaining !== null) setRateLimit(res.rateLimitRemaining)
        setStatus('done')
      } catch (e) {
        if (id !== runId.current) return
        setError(toPipelineError(e))
        setStatus('error')
      }
    },
    [fetchFn],
  )

  const dismissError = useCallback(() => setError(null), [])

  return { status, stage, rateLimit, result, error, run, dismissError }
}

import type { RepoInput, RepoMeta, ResurrectionKit, DeathCertificate } from './types.ts'
import { resolveRepoMeta } from './githubClient.ts'
import { collectRelics } from './relicCollector.ts'
import { resolveAtDate } from './resolveAtDate.ts'
import { renderDockerfile, isTwoStageViable } from './kit/dockerfile.ts'
import { renderLockfile, renderRequirementsIn } from './kit/lockfile.ts'
import { renderResurrectionMd } from './kit/resurrectionMd.ts'
import { buildDeathCertificate } from './certificate.ts'

export interface PipelineResult {
  meta: RepoMeta
  kit: ResurrectionKit
  certificate: DeathCertificate
  warnings: string[]
  rateLimitRemaining: number | null
  pythonVersion: string
  resolvedCount: number
}

/**
 * Run the full Lazarus pipeline:
 * 1. Resolve repo metadata (time of death)
 * 2. Collect relics (dependency files or import scan)
 * 3. Time-travel resolve all packages
 * 4. Generate resurrection kit
 * 5. Build death certificate
 */
export type PipelineStage = 1 | 2 | 3 | 4 | 5

export async function runPipeline(
  input: RepoInput,
  fetchFn: typeof fetch = globalThis.fetch,
  onStage: (stage: PipelineStage, rateLimitRemaining: number | null) => void = () => {},
): Promise<PipelineResult> {
  // Stage 1: Time of Death
  onStage(1, null)
  const { meta, rateLimitRemaining } = await resolveRepoMeta(
    input.url,
    {
      ref: input.ref,
      overrideDate: input.overrideDate,
      token: input.token,
    },
    fetchFn,
  )

  // Stage 2: Relic Collection
  onStage(2, rateLimitRemaining)
  // We use a placeholder Python version for stdlib filtering during import scan;
  // the actual version is determined in Stage 3.
  const relicResult = await collectRelics(
    meta.owner,
    meta.repo,
    meta.headSha,
    '3.9', // placeholder; will be refined after resolution
    input.token,
    fetchFn,
  )

  const warnings = [...relicResult.warnings]

  // Stage 3: Time-Travel Resolution
  onStage(3, rateLimitRemaining)
  const resolutionResult = await resolveAtDate(
    relicResult.requirements,
    meta.timeOfDeath,
    [], // source texts for Python 2 detection (would be fetched in real usage)
    fetchFn,
  )

  // Stage 4: Resurrection Kit
  onStage(4, rateLimitRemaining)
  const { dockerfile, strategy } = renderDockerfile(
    resolutionResult.pythonVersion,
    meta.timeOfDeath,
  )

  const lockfile = renderLockfile(resolutionResult.resolved)
  const requirementsIn = renderRequirementsIn(resolutionResult.resolved)

  const todDate = meta.timeOfDeath.split('T')[0]!
  const uvOneLiner = isTwoStageViable(resolutionResult.pythonVersion)
    ? `uv pip install --system --exclude-newer ${todDate} -r requirements.lock.txt`
    : `pip install -r requirements.lock.txt`

  const resurrectionMd = renderResurrectionMd(
    input.url,
    meta.timeOfDeath,
    resolutionResult,
    strategy,
  )

  const kit: ResurrectionKit = {
    dockerfile,
    requirementsIn,
    lockfile,
    resurrectionMd,
    uvOneLiner,
    dockerfileStrategy: strategy,
  }

  // Stage 5: Death Certificate
  onStage(5, rateLimitRemaining)
  const certificate = buildDeathCertificate(resolutionResult, strategy)

  return {
    meta,
    kit,
    certificate,
    warnings,
    rateLimitRemaining,
    pythonVersion: resolutionResult.pythonVersion,
    resolvedCount: resolutionResult.resolved.length,
  }
}

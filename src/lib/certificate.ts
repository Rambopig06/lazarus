import type {
  ResolutionResult,
  DeathCertificate,
  CertificateItem,
  Confidence,
} from './types.ts'
import type { DockerfileStrategy } from './kit/dockerfile.ts'

// System library dependency patterns from Req 7.7
const SYSTEM_LIB_PATTERNS: Array<{ pattern: RegExp; detail: string }> = [
  {
    pattern: /^tensorflow-gpu$/i,
    detail: 'tensorflow-gpu requires CUDA and cuDNN system libraries. Verify GPU driver compatibility.',
  },
  {
    pattern: /^torch$/i,
    detail: 'PyTorch may require CUDA libraries for GPU support. Verify CUDA version compatibility.',
  },
  {
    pattern: /^opencv-/i,
    detail: 'OpenCV requires system libraries (libglib2.0, libsm6, libxrender1). Install them in the Dockerfile.',
  },
  {
    pattern: /^psycopg2$/i,
    detail: 'psycopg2 (non-binary) requires PostgreSQL development headers (libpq-dev). Use psycopg2-binary for a simpler install.',
  },
  {
    pattern: /^mysqlclient$/i,
    detail: 'mysqlclient requires MySQL development headers (default-libmysqlclient-dev). Consider PyMySQL as a pure-Python alternative.',
  },
]

export function buildDeathCertificate(
  result: ResolutionResult,
  strategy: DockerfileStrategy,
): DeathCertificate {
  const items: CertificateItem[] = []

  // Items from unresolved packages
  for (const u of result.unresolved) {
    const severity =
      u.reason === 'pinned-version-yanked' ? 'warning' : 'blocker'

    items.push({
      package: u.name,
      reason: u.reason,
      severity,
      detail: u.detail,
    })
  }

  // System library dependency warnings for resolved packages
  for (const resolved of result.resolved) {
    for (const { pattern, detail } of SYSTEM_LIB_PATTERNS) {
      if (pattern.test(resolved.name)) {
        items.push({
          package: resolved.name,
          reason: 'system-library-dependency',
          severity: 'warning',
          detail,
        })
        break
      }
    }
  }

  // Single-stage fallback warning
  if (strategy === 'single-stage-fallback') {
    items.push({
      reason: 'single-stage-fallback',
      severity: 'warning',
      detail:
        `Python ${result.pythonVersion} is below uv's minimum supported target version (3.8). ` +
        'The single-stage fallback Dockerfile is used. Transitive dependencies are NOT date-locked. ' +
        'Manual verification of transitive dependency versions is required.',
    })
  }

  // Compute overall confidence
  let overallConfidence: Confidence
  const hasBlocker = items.some((i) => i.severity === 'blocker')
  const hasWarning = items.some((i) => i.severity === 'warning')

  if (hasBlocker) {
    overallConfidence = 'low'
  } else if (hasWarning) {
    overallConfidence = 'medium'
  } else {
    overallConfidence = 'high'
  }

  return { items, overallConfidence }
}

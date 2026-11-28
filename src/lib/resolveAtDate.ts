import type {
  ParsedRequirement,
  ResolvedPackage,
  UnresolvedPackage,
  ResolutionResult,
  UnresolvedReason,
} from './types.ts'
import { fetchPyPIData, type PyPIRelease } from './pypiClient.ts'
import { pythonCandidatesForDate } from './pythonForDate.ts'

/**
 * Minimal PEP 440 version comparison.
 * Parses versions as dot-separated numeric tuples.
 */
function parseVersion(v: string): number[] {
  return v
    .replace(/[^0-9.]/g, '.')
    .split('.')
    .filter(Boolean)
    .map(Number)
}

function compareVersions(a: string, b: string): number {
  const av = parseVersion(a)
  const bv = parseVersion(b)
  for (let i = 0; i < Math.max(av.length, bv.length); i++) {
    const ad = av[i] ?? 0
    const bd = bv[i] ?? 0
    if (ad !== bd) return ad - bd
  }
  return 0
}

/**
 * Check whether a version string satisfies a PEP 440-like specifier.
 * Handles: ==, !=, >=, <=, >, <, ~=, ^, *-wildcards in ==.
 */
export function satisfiesSpecifier(version: string, specifier: string | null): boolean {
  if (!specifier) return true

  const clauses = specifier
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  for (const clause of clauses) {
    const m = /^([><=!~^]+)\s*(.+)$/.exec(clause)
    if (!m) continue
    const op = m[1]!.trim()
    const spec = m[2]!.trim()

    if (op === '==' && spec.endsWith('.*')) {
      const prefix = spec.slice(0, -2)
      if (!version.startsWith(prefix + '.') && version !== prefix) return false
      continue
    }

    const cmp = compareVersions(version, spec)
    if (op === '==' && cmp !== 0) return false
    if (op === '!=' && cmp === 0) return false
    if (op === '>=' && cmp < 0) return false
    if (op === '<=' && cmp > 0) return false
    if (op === '>' && cmp <= 0) return false
    if (op === '<' && cmp >= 0) return false
    if (op === '~=') {
      if (cmp < 0) return false
      const parts = spec.split('.')
      if (parts.length >= 2) {
        const upper = parts.slice(0, -1).join('.')
        if (compareVersions(version, upper) >= 0) return false
      }
    }
    if (op === '^') {
      if (cmp < 0) return false
      const parts = spec.split('.')
      const major = Number(parts[0]!)
      if (compareVersions(version, String(major + 1)) >= 0) return false
    }
  }
  return true
}

/** Check whether a requires_python specifier allows the given python version */
function pythonVersionAllowed(requiresPython: string | undefined, pyVersion: string): boolean {
  if (!requiresPython) return true
  return satisfiesSpecifier(pyVersion, requiresPython)
}

/**
 * Find the best matching release for a package at or before timeOfDeath,
 * satisfying the given specifier, requires_python, and wheel/sdist availability.
 */
function pickRelease(
  releases: PyPIRelease[],
  specifier: string | null,
  timeOfDeath: string,
  pythonVersion: string,
): PyPIRelease | null {
  const eligible = releases.filter(
    (r) =>
      r.uploadTime <= timeOfDeath &&
      !r.yanked &&
      satisfiesSpecifier(r.version, specifier) &&
      pythonVersionAllowed(r.requiresPython, pythonVersion),
  )

  if (eligible.length === 0) return null

  // Pick newest by uploadTime, then by version as tiebreaker
  eligible.sort((a, b) => {
    const timeCmp = b.uploadTime.localeCompare(a.uploadTime)
    if (timeCmp !== 0) return timeCmp
    return compareVersions(b.version, a.version)
  })

  return eligible[0] ?? null
}

// Discriminated union for per-package resolution outcome
type PackageOutcome =
  | { tag: 'resolved'; pkg: ResolvedPackage }
  | { tag: 'unresolved'; name: string; reason: UnresolvedReason; detail: string }

/**
 * Attempt to resolve all requirements against a specific Python version.
 */
async function resolveForPythonVersion(
  requirements: ParsedRequirement[],
  timeOfDeath: string,
  pythonVersion: string,
  fetchFn: typeof fetch,
): Promise<{
  resolved: ResolvedPackage[]
  unresolved: UnresolvedPackage[]
}> {
  const outcomes = await Promise.all(
    requirements.map(async (req): Promise<PackageOutcome> => {
      let data
      try {
        data = await fetchPyPIData(req.name, fetchFn)
      } catch (err: unknown) {
        const e = err as { kind?: string }
        if (e.kind === 'PypiNotFoundError') {
          return {
            tag: 'unresolved',
            name: req.name,
            reason: 'not-on-pypi',
            detail: `${req.name} was not found on PyPI`,
          }
        }
        return {
          tag: 'unresolved',
          name: req.name,
          reason: 'pypi-error',
          detail: `PyPI request failed for ${req.name}`,
        }
      }

      const allReleases = data.releases

      // Exact pin: ==X.Y.Z (not wildcard)
      if (req.specifier?.startsWith('==') && !req.specifier.includes('*')) {
        const pinnedVer = req.specifier.slice(2).trim()
        const pinnedRelease = allReleases.find((r) => r.version === pinnedVer)

        if (!pinnedRelease) {
          return {
            tag: 'unresolved',
            name: req.name,
            reason: 'not-on-pypi',
            detail: `Pinned version ${pinnedVer} not found on PyPI`,
          }
        }
        if (pinnedRelease.yanked) {
          return {
            tag: 'unresolved',
            name: req.name,
            reason: 'pinned-version-yanked',
            detail: `Pinned version ${pinnedVer} is yanked`,
          }
        }
        if (pinnedRelease.uploadTime > timeOfDeath) {
          return {
            tag: 'unresolved',
            name: req.name,
            reason: 'did-not-exist-yet',
            detail: `Pinned version ${pinnedVer} was uploaded after time of death`,
          }
        }

        return {
          tag: 'resolved',
          pkg: {
            name: req.name,
            version: pinnedVer,
            uploadTime: pinnedRelease.uploadTime,
            source: req.source,
            yanked: false,
            requiresPython: pinnedRelease.requiresPython,
          },
        }
      }

      // Range or unconstrained
      const eligibleBeforeTod = allReleases.filter((r) => r.uploadTime <= timeOfDeath)

      if (eligibleBeforeTod.length === 0) {
        return {
          tag: 'unresolved',
          name: req.name,
          reason: 'did-not-exist-yet',
          detail: `No release of ${req.name} existed on or before ${timeOfDeath}`,
        }
      }

      const allYanked = eligibleBeforeTod.every((r) => r.yanked)
      if (allYanked) {
        return {
          tag: 'unresolved',
          name: req.name,
          reason: 'only-yanked',
          detail: `All releases of ${req.name} on or before ${timeOfDeath} are yanked`,
        }
      }

      const best = pickRelease(allReleases, req.specifier, timeOfDeath, pythonVersion)
      if (!best) {
        const anyMatchingSpec = eligibleBeforeTod.some(
          (r) => !r.yanked && satisfiesSpecifier(r.version, req.specifier),
        )
        if (!anyMatchingSpec) {
          return {
            tag: 'unresolved',
            name: req.name,
            reason: 'did-not-exist-yet',
            detail: `No release of ${req.name} matching ${req.specifier ?? '(any)'} existed on or before ${timeOfDeath}`,
          }
        }
        return {
          tag: 'unresolved',
          name: req.name,
          reason: 'python-version-conflict',
          detail: `No release of ${req.name} satisfies requires_python for Python ${pythonVersion}`,
        }
      }

      return {
        tag: 'resolved',
        pkg: {
          name: req.name,
          version: best.version,
          uploadTime: best.uploadTime,
          source: req.source,
          yanked: false,
          requiresPython: best.requiresPython,
        },
      }
    }),
  )

  const resolved: ResolvedPackage[] = []
  const unresolved: UnresolvedPackage[] = []

  for (const outcome of outcomes) {
    if (outcome.tag === 'resolved') {
      resolved.push(outcome.pkg)
    } else {
      unresolved.push({
        name: outcome.name,
        reason: outcome.reason,
        detail: outcome.detail,
      })
    }
  }

  return { resolved, unresolved }
}

/**
 * Main time-travel resolver.
 * Iterates CPython candidates newest→oldest, accepts the first where all packages resolve.
 * Falls back to candidate with fewest failures.
 */
export async function resolveAtDate(
  requirements: ParsedRequirement[],
  timeOfDeath: string,
  sourceTexts: string[] = [],
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<ResolutionResult> {
  const candidates = pythonCandidatesForDate(timeOfDeath, sourceTexts)

  if (candidates.length === 0) {
    return {
      resolved: [],
      unresolved: requirements.map((req) => ({
        name: req.name,
        reason: 'python-version-conflict' as const,
        detail: 'No Python version available for this time of death',
      })),
      pythonVersion: '3.9',
    }
  }

  let bestResult: { resolved: ResolvedPackage[]; unresolved: UnresolvedPackage[] } | null = null
  let bestPythonVersion = candidates[0]!

  for (const pyVersion of candidates) {
    const result = await resolveForPythonVersion(requirements, timeOfDeath, pyVersion, fetchFn)

    if (result.unresolved.length === 0) {
      return {
        resolved: result.resolved,
        unresolved: [],
        pythonVersion: pyVersion,
      }
    }

    if (!bestResult || result.unresolved.length < bestResult.unresolved.length) {
      bestResult = result
      bestPythonVersion = pyVersion
    }
  }

  // No perfect match — use candidate with fewest failures
  const finalResult = bestResult!
  return {
    resolved: finalResult.resolved,
    unresolved: finalResult.unresolved,
    pythonVersion: bestPythonVersion,
  }
}

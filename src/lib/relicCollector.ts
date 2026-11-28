import type { ParsedRequirement } from './types.ts'
import { fetchTree, fetchRawFile } from './githubClient.ts'
import { parseRequirements, parseSelfReference } from './parsers/requirements.ts'
import { parseSetupPyFull } from './parsers/setupPy.ts'
import { parseSetupCfg } from './parsers/setupCfg.ts'
import { parsePyproject } from './parsers/pyproject.ts'
import { parsePipfile } from './parsers/pipfile.ts'
import { parseEnvironmentYml } from './parsers/environmentYml.ts'
import { scanImports } from './importScan.ts'

const DEP_FILES = [
  'requirements.txt',
  'setup.py',
  'setup.cfg',
  'pyproject.toml',
  'Pipfile',
  'environment.yml',
]

/** Files at root or exactly one subdirectory level */
function isEligiblePath(path: string): boolean {
  const parts = path.split('/')
  return parts.length === 1 || parts.length === 2
}

function isEligiblePyPath(path: string): boolean {
  if (!path.endsWith('.py')) return false
  const parts = path.split('/')
  return parts.length <= 3 // root (1), one level (2), two levels (3)
}

/**
 * Merge ParsedRequirement arrays by name (case-insensitive).
 * Prefers the most specific specifier (exact pin > range > unconstrained).
 */
export function mergeRequirements(lists: ParsedRequirement[][]): ParsedRequirement[] {
  const map = new Map<string, ParsedRequirement>()

  for (const list of lists) {
    for (const req of list) {
      const key = req.name.toLowerCase()
      const existing = map.get(key)
      if (!existing) {
        map.set(key, req)
        continue
      }
      // Prefer more specific specifier
      const existingSpec = existing.specifier ?? ''
      const newSpec = req.specifier ?? ''
      if (newSpec.startsWith('==') && !existingSpec.startsWith('==')) {
        map.set(key, req)
      } else if (!existingSpec && newSpec) {
        map.set(key, req)
      }
    }
  }

  return [...map.values()]
}

export interface RelicCollectorResult {
  requirements: ParsedRequirement[]
  warnings: string[]
}

/**
 * Scan requirements.txt text for self-referential editable lines ("-e .", ".[extra]")
 * and return the list of extra names requested.
 */
function extractSelfReferenceExtras(reqText: string): string[] {
  const extras: string[] = []
  for (const rawLine of reqText.split('\n')) {
    const line = rawLine.split('#')[0]!.trim()
    const ref = parseSelfReference(line)
    if (ref !== null) {
      extras.push(...ref.extras)
    }
  }
  return extras
}

/**
 * Collect dependency requirements from a repository tree.
 * Falls back to import scanning if no dependency files found.
 *
 * Self-referential lines in requirements.txt ("-e .", "-e .[extra]") are resolved
 * by reading the project's own setup.py / setup.cfg / pyproject.toml and including
 * the requested extras.
 */
export async function collectRelics(
  owner: string,
  repo: string,
  sha: string,
  pythonVersion: string,
  token?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<RelicCollectorResult> {
  const warnings: string[] = []

  // Fetch tree
  const treeInfo = await fetchTree(owner, repo, sha, token, fetchFn)

  if (treeInfo.truncated) {
    warnings.push(
      'Repository tree is too large to fetch completely. Some dependency files may be missed.',
    )
  }

  // Find dependency files at root or one level deep
  const depFilePaths = treeInfo.items
    .filter((item) => item.type === 'blob')
    .filter((item) => {
      const base = item.path.split('/').pop() ?? ''
      return DEP_FILES.includes(base) && isEligiblePath(item.path)
    })
    .map((item) => item.path)

  if (depFilePaths.length > 0) {
    // Fetch all dep files first
    const fileTexts = new Map<string, string>()
    for (const path of depFilePaths) {
      try {
        fileTexts.set(path, await fetchRawFile(owner, repo, sha, path, fetchFn))
      } catch (e) {
        warnings.push(`Failed to fetch ${path}: ${String(e)}`)
      }
    }

    // Build a map of base filename → path for quick lookup
    const baseToPath = new Map<string, string>()
    for (const path of fileTexts.keys()) {
      const base = path.split('/').pop() ?? path
      // Prefer root-level files over nested ones
      if (!baseToPath.has(base) || !path.includes('/')) {
        baseToPath.set(base, path)
      }
    }

    const parsedLists: ParsedRequirement[][] = []

    for (const [path, text] of fileTexts) {
      const base = path.split('/').pop() ?? path
      try {
        switch (base) {
          case 'requirements.txt': {
            // Parse regular requirements
            parsedLists.push(parseRequirements(text, path))

            // Handle self-referential lines: resolve extras from setup.py etc.
            const requestedExtras = extractSelfReferenceExtras(text)
            if (requestedExtras.length > 0 || text.split('\n').some(l => parseSelfReference(l.split('#')[0]!.trim()) !== null)) {
              // Self-reference present — pull in the project's own setup.py / setup.cfg / pyproject.toml
              const setupPyPath = baseToPath.get('setup.py')
              const setupCfgPath = baseToPath.get('setup.cfg')
              const pyprojectPath = baseToPath.get('pyproject.toml')

              if (setupPyPath) {
                const setupText = fileTexts.get(setupPyPath)
                if (setupText) {
                  const { installRequires, extrasRequire } = parseSetupPyFull(setupText, setupPyPath)
                  parsedLists.push(installRequires)
                  for (const extra of requestedExtras) {
                    const extraDeps = extrasRequire[extra]
                    if (extraDeps) parsedLists.push(extraDeps)
                  }
                }
              } else if (setupCfgPath) {
                const cfgText = fileTexts.get(setupCfgPath)
                if (cfgText) parsedLists.push(parseSetupCfg(cfgText, setupCfgPath))
              } else if (pyprojectPath) {
                const pyText = fileTexts.get(pyprojectPath)
                if (pyText) parsedLists.push(parsePyproject(pyText, pyprojectPath))
              }
            }
            break
          }
          case 'setup.py': {
            // Only add install_requires here; extras are picked up via requirements.txt self-ref
            const { installRequires } = parseSetupPyFull(text, path)
            parsedLists.push(installRequires)
            break
          }
          case 'setup.cfg':
            parsedLists.push(parseSetupCfg(text, path))
            break
          case 'pyproject.toml':
            parsedLists.push(parsePyproject(text, path))
            break
          case 'Pipfile':
            parsedLists.push(parsePipfile(text, path))
            break
          case 'environment.yml':
            parsedLists.push(parseEnvironmentYml(text, path))
            break
        }
      } catch (e) {
        warnings.push(`Failed to parse ${path}: ${String(e)}`)
      }
    }

    return { requirements: mergeRequirements(parsedLists), warnings }
  }

  // Fallback: import scanning
  const pyPaths = treeInfo.items
    .filter((item) => item.type === 'blob' && isEligiblePyPath(item.path))
    .slice(0, 50)
    .map((item) => item.path)

  const fileContents: string[] = []
  for (const path of pyPaths) {
    try {
      const text = await fetchRawFile(owner, repo, sha, path, fetchFn)
      fileContents.push(text)
    } catch {
      // skip unreadable files
    }
  }

  const requirements = scanImports(fileContents, pythonVersion)
  return { requirements, warnings }
}

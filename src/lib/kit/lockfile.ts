import type { ResolvedPackage } from '../types.ts'

/**
 * Render a requirements.lock.txt from resolved packages.
 * Format: one `name==version` line per package, sorted alphabetically.
 */
export function renderLockfile(resolved: ResolvedPackage[]): string {
  const lines = resolved
    .map((p) => `${p.name}==${p.version}`)
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
  return lines.join('\n') + (lines.length > 0 ? '\n' : '')
}

export interface LockfileEntry {
  name: string
  version: string
}

/**
 * Parse a requirements.lock.txt back to { name, version }[].
 */
export function parseLockfile(text: string): LockfileEntry[] {
  const results: LockfileEntry[] = []
  for (const rawLine of text.split('\n')) {
    const line = rawLine.split('#')[0]!.trim()
    if (!line) continue
    const eqIdx = line.indexOf('==')
    if (eqIdx === -1) continue
    const name = line.slice(0, eqIdx).trim()
    const version = line.slice(eqIdx + 2).trim()
    if (name && version) {
      results.push({ name, version })
    }
  }
  return results
}

/**
 * Render a requirements.in file (direct dependencies, sorted alphabetically).
 */
export function renderRequirementsIn(resolved: ResolvedPackage[]): string {
  const lines = resolved
    .map((p) => `${p.name}==${p.version}`)
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
  return lines.join('\n') + (lines.length > 0 ? '\n' : '')
}

import type { ParsedRequirement } from '../types.ts'
import type { ParseError } from '../types.ts'

/**
 * Parse Pipfile: extract [packages] section.
 * Maps "*" version to null specifier (unconstrained).
 */
export function parsePipfile(text: string, source = 'Pipfile'): ParsedRequirement[] {
  try {
    const results: ParsedRequirement[] = []
    const lines = text.split('\n')
    let inPackages = false

    for (const rawLine of lines) {
      const line = rawLine.split('#')[0]!.trim()
      if (!line) continue

      const sectionMatch = /^\[([^\]]+)\]/.exec(line)
      if (sectionMatch) {
        inPackages = sectionMatch[1]!.trim() === 'packages'
        continue
      }

      if (!inPackages) continue

      // key = "version" or key = {version = "...", ...} or key = "*"
      const eqIdx = line.indexOf('=')
      if (eqIdx === -1) continue

      const name = line.slice(0, eqIdx).trim()
      const valRaw = line.slice(eqIdx + 1).trim()

      if (!name || name.startsWith('[')) continue

      let specifier: string | null = null

      if (valRaw === '"*"' || valRaw === "'*'" || valRaw === '*') {
        specifier = null
      } else if (valRaw.startsWith('{')) {
        // Inline table
        const vm = /version\s*=\s*['"]([^'"]*)['"]/i.exec(valRaw)
        if (vm) {
          const v = vm[1]!.trim()
          specifier = v === '*' || v === '' ? null : v
        }
      } else {
        // Quoted string
        const vm = /['"]([^'"]*)['"]/g.exec(valRaw)
        if (vm) {
          const v = vm[1]!.trim()
          specifier = v === '*' || v === '' ? null : v
        }
      }

      results.push({ name, specifier, source })
    }

    return results
  } catch (e) {
    throw {
      kind: 'ParseError',
      filename: source,
      detail: String(e),
    } satisfies ParseError
  }
}

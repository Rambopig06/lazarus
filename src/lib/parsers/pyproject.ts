import type { ParsedRequirement } from '../types.ts'
import { parseRequirements } from './requirements.ts'
import type { ParseError } from '../types.ts'

/**
 * Minimal TOML parser sufficient for pyproject.toml dependency sections.
 * Handles PEP 621 [project].dependencies array and Poetry [tool.poetry.dependencies] table.
 */

function parseTOMLDepsArray(block: string): string[] {
  // Extract all quoted strings from an array block
  const results: string[] = []
  const re = /['"]([^'"]+)['"]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(block)) !== null) {
    results.push(m[1]!.trim())
  }
  return results
}

function parseTOMLTable(block: string): Record<string, string> {
  // Parse key = "value" or key = {version = "value", ...} lines
  const result: Record<string, string> = {}
  const lines = block.split('\n')
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('[')) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx === -1) continue
    const key = trimmed.slice(0, eqIdx).trim()
    const valRaw = trimmed.slice(eqIdx + 1).trim()

    // Skip sub-table headers
    if (key.startsWith('[')) continue

    if (valRaw.startsWith('{')) {
      // Inline table: extract version = "..."
      const vm = /version\s*=\s*['"]([^'"]*)['"]/i.exec(valRaw)
      if (vm) result[key] = vm[1]!
    } else {
      const vm = /['"]([^'"]*)['"]/g.exec(valRaw)
      if (vm) result[key] = vm[1]!
    }
  }
  return result
}

export function parsePyproject(text: string, source = 'pyproject.toml'): ParsedRequirement[] {
  try {
    const results: ParsedRequirement[] = []

    // PEP 621: [project] → dependencies = [...]
    const pep621Re = /\[project\][\s\S]*?^dependencies\s*=\s*\[([\s\S]*?)\]/m
    const pep621 = pep621Re.exec(text)
    if (pep621) {
      for (const dep of parseTOMLDepsArray(pep621[1]!)) {
        results.push(...parseRequirements(dep, source))
      }
    }

    // Poetry: [tool.poetry.dependencies] → table with key = "version" or "*"
    const poetryRe = /\[tool\.poetry\.dependencies\]([\s\S]*?)(?=^\s*\[|\s*$(?![\s\S]))/m
    const poetry = poetryRe.exec(text) ??
      // Fallback: match to end of string if no next section
      /\[tool\.poetry\.dependencies\]([\s\S]*)$/.exec(text)
    if (poetry) {
      const table = parseTOMLTable(poetry[1]!)
      for (const [pkg, ver] of Object.entries(table)) {
        if (pkg.toLowerCase() === 'python') continue
        // Poetry uses "^1.2.3" or ">=1.0" etc.; pass through as-is if already specifier-like
        const spec = /^[><=!~^]/.test(ver) ? ver : ver === '*' || ver === '' ? null : ver
        results.push({ name: pkg, specifier: spec, source })
      }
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

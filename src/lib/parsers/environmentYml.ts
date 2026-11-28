import type { ParsedRequirement } from '../types.ts'
import { parseRequirements } from './requirements.ts'
import type { ParseError } from '../types.ts'

/**
 * Parse environment.yml (conda): extract only pip: block entries.
 * Ignores conda-only packages.
 */
export function parseEnvironmentYml(
  text: string,
  source = 'environment.yml',
): ParsedRequirement[] {
  try {
    const results: ParsedRequirement[] = []
    const lines = text.split('\n')
    let inDependencies = false
    let inPip = false

    for (const rawLine of lines) {
      const line = rawLine.split('#')[0]! // strip comments

      // Detect top-level keys
      const topKeyMatch = /^(\w[\w-]*):\s*/.exec(line)
      if (topKeyMatch) {
        inDependencies = topKeyMatch[1]!.trim() === 'dependencies'
        inPip = false
        continue
      }

      if (!inDependencies) continue

      // Indented list items
      const indentedMatch = /^(\s+)-\s*(.+)/.exec(line)
      if (!indentedMatch) {
        // If we see a non-indented, non-comment, non-empty line and we're in dependencies,
        // we might be leaving the section
        if (line.trim() && !/^\s/.test(line)) {
          inDependencies = false
          inPip = false
        }
        continue
      }

      const indent = indentedMatch[1]!.length
      const item = indentedMatch[2]!.trim()

      if (indent <= 2) {
        // Top-level dependency list item
        if (item.toLowerCase() === 'pip:' || item.toLowerCase() === 'pip') {
          inPip = true
        } else {
          inPip = false
          // conda-only package, skip
        }
        continue
      }

      // Deeper indented → pip block item
      if (inPip) {
        const parsed = parseRequirements(item, source)
        results.push(...parsed)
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

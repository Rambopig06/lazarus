import type { ParsedRequirement } from '../types.ts'

// PEP 508 version specifier characters
const SPECIFIER_RE = /^([A-Za-z0-9_.-]+(?:\[.*?\])?)(\s*(?:[><=!~^]+\s*[A-Za-z0-9.*]+\s*,?\s*)*)/

/** Extras extracted from an editable/path self-reference line, e.g. "-e .[pg,pandas]" */
export interface SelfReferenceExtras {
  extras: string[]
}

/**
 * Detect a self-referential line: "-e .", "-e .[extra,...]", ".[extra,...]", "./[extra]"
 * Returns the list of requested extras (may be empty), or null if the line is not self-referential.
 */
export function parseSelfReference(line: string): SelfReferenceExtras | null {
  const trimmed = line.trim()

  // Pattern: optional "-e " or nothing, then "." or "./" possibly with "[extras]"
  // Examples: "-e .", "-e .[pg]", "-e .[pg,pandas]", ".[pg]", "./[pg]"
  const selfRefRe = /^(?:-e\s+)?\.(?:\/)?(?:\[([^\]]*)\])?\s*$/
  const m = selfRefRe.exec(trimmed)
  if (!m) return null

  const extrasRaw = m[1] ?? ''
  const extras = extrasRaw
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)
  return { extras }
}

/**
 * Parse requirements.txt format: PEP 508 package specs.
 * Skips comment lines (#) and editable installs (-e).
 * Self-referential lines ("-e .", ".[extra]") are skipped here;
 * the relic collector handles them separately via parseSelfReference.
 */
export function parseRequirements(
  text: string,
  source = 'requirements.txt',
): ParsedRequirement[] {
  const results: ParsedRequirement[] = []
  for (const rawLine of text.split('\n')) {
    const line = rawLine.split('#')[0]!.trim()
    if (!line) continue

    // Skip -r, -c includes
    if (line.startsWith('-r') || line.startsWith('-c')) continue

    // Skip self-references: -e ., .[extra], etc.
    if (parseSelfReference(line) !== null) continue

    // Skip other editable installs (git+, svn+, etc.)
    if (line.startsWith('-e')) continue

    const m = SPECIFIER_RE.exec(line)
    if (!m) continue

    // Strip extras like package[extra] → keep name without extras for PyPI lookup
    const rawName = m[1]!
    const name = rawName.replace(/\[.*?\]/, '').trim()
    if (!name) continue

    const specRaw = m[2]?.trim() ?? ''
    const specifier = specRaw || null

    results.push({ name, specifier, source })
  }
  return results
}

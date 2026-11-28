import type { ParsedRequirement } from '../types.ts'
import { parseRequirements } from './requirements.ts'

/**
 * Extract quoted strings from a Python list literal block (content between [ and ]).
 */
function extractStringsFromList(block: string): string[] {
  const results: string[] = []
  const re = /['"]([^'"]+)['"]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(block)) !== null) {
    const s = m[1]!.trim()
    if (s) results.push(s)
  }
  return results
}

/**
 * Find the content of a top-level Python list literal assigned to `varName`.
 * e.g.  requires = [\n  "foo",\n  "bar",\n]
 * Returns the content between the brackets, or null if not found.
 */
function findListVar(text: string, varName: string): string | null {
  // Match: varName = [ ... ] at the top level (not indented inside a function/class)
  // Allow optional type annotation: varName: list = [...]
  const re = new RegExp(
    `^${varName}\\s*(?::[^=]+)?=\\s*\\[([\\s\\S]*?)\\]`,
    'm',
  )
  const m = re.exec(text)
  return m ? (m[1] ?? null) : null
}

/**
 * Find the content of a top-level Python dict literal assigned to `varName`.
 * Returns the content between the braces, or null.
 */
function findDictVar(text: string, varName: string): string | null {
  const re = new RegExp(
    `^${varName}\\s*(?::[^=]+)?=\\s*\\{([\\s\\S]*?)\\}`,
    'm',
  )
  const m = re.exec(text)
  return m ? (m[1] ?? null) : null
}

/**
 * Parse a Python dict literal block (between braces) into key → string[] entries.
 * Each key is a quoted string; each value is a quoted string or a list of quoted strings.
 *
 * Uses balanced bracket matching so entries like "tablib[pandas]" are handled correctly.
 */
function parseDictExtras(block: string): Record<string, string[]> {
  const result: Record<string, string[]> = {}

  // Walk the block character by character, finding key: value pairs.
  // State machine: find a quoted key, then ':', then a value (quoted string or [...] list).
  let i = 0
  while (i < block.length) {
    // Skip whitespace, commas, comments
    if (/[\s,#]/.test(block[i]!)) { i++; continue }

    // Start of a quoted key
    const quoteChar = block[i]
    if (quoteChar !== '"' && quoteChar !== "'") { i++; continue }

    // Read the key
    const keyStart = i + 1
    i++
    while (i < block.length && block[i] !== quoteChar) i++
    const key = block.slice(keyStart, i)
    i++ // skip closing quote

    // Skip whitespace and colon
    while (i < block.length && /[\s:]/.test(block[i]!)) i++

    if (i >= block.length) break

    // Read the value
    const valChar = block[i]
    if (valChar === '[') {
      // List value: find balanced ]
      let depth = 0
      const valStart = i
      while (i < block.length) {
        if (block[i] === '[') depth++
        else if (block[i] === ']') { depth--; if (depth === 0) { i++; break } }
        i++
      }
      const listContent = block.slice(valStart + 1, i - 1)
      result[key] = extractStringsFromList(listContent)
    } else if (valChar === '"' || valChar === "'") {
      // Single quoted string value
      const vq = valChar
      i++ // skip opening quote
      const vStart = i
      while (i < block.length && block[i] !== vq) i++
      const v = block.slice(vStart, i)
      i++ // skip closing quote
      result[key] = v ? [v] : []
    } else {
      i++
    }
  }

  return result
}

/**
 * Resolve a setup() keyword argument value that may be:
 * - An inline list literal:   ["foo", "bar"]
 * - A variable reference:     requires  (look up in module-level assignments)
 *
 * Returns the extracted string values.
 */
function resolveSetupArg(argValue: string, text: string): string[] {
  const trimmed = argValue.trim()

  if (trimmed.startsWith('[')) {
    // Inline list
    return extractStringsFromList(trimmed.slice(1))
  }

  // Variable name reference — look it up
  const varName = trimmed.replace(/,$/, '').trim()
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(varName)) {
    const listContent = findListVar(text, varName)
    if (listContent !== null) return extractStringsFromList(listContent)
  }

  return []
}

/**
 * Resolve an extras_require value that may be:
 * - An inline dict literal:   {"pg": ["psycopg2-binary"], ...}
 * - A variable reference:     extras  (look it up)
 *
 * Returns Record<extraName, string[]>.
 */
function resolveExtrasArg(
  argValue: string,
  text: string,
): Record<string, string[]> {
  const trimmed = argValue.trim()

  if (trimmed.startsWith('{')) {
    return parseDictExtras(trimmed.slice(1))
  }

  const varName = trimmed.replace(/,$/, '').trim()
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(varName)) {
    const dictContent = findDictVar(text, varName)
    if (dictContent !== null) return parseDictExtras(dictContent)
  }

  return {}
}

/**
 * Extract the value portion of a setup() keyword argument.
 * Handles both single-line and multi-line values, including nested brackets.
 *
 * Returns the raw value string (from after `key=` to the balancing close, exclusive).
 */
function extractSetupArgValue(text: string, key: string): string | null {
  // Find `key=` inside the setup(...) call
  const keyRe = new RegExp(`\\b${key}\\s*=\\s*`, 'g')
  const m = keyRe.exec(text)
  if (!m) return null

  const start = m.index + m[0].length
  const ch = text[start]

  if (ch === '[' || ch === '{') {
    // Find balanced closing bracket
    const open = ch
    const close = ch === '[' ? ']' : '}'
    let depth = 0
    let i = start
    while (i < text.length) {
      if (text[i] === open) depth++
      else if (text[i] === close) {
        depth--
        if (depth === 0) return text.slice(start, i + 1)
      }
      i++
    }
    return null
  }

  // Variable reference or simple value: read until comma or )
  const end = text.indexOf(',', start)
  const end2 = text.indexOf(')', start)
  const stop = end === -1 ? end2 : end2 === -1 ? end : Math.min(end, end2)
  if (stop === -1) return text.slice(start)
  return text.slice(start, stop)
}

export interface SetupPyResult {
  installRequires: ParsedRequirement[]
  extrasRequire: Record<string, ParsedRequirement[]>
}

/**
 * Parse setup.py: extract install_requires and extras_require.
 * No eval. Handles variable references via regex/AST-lite.
 */
export function parseSetupPyFull(text: string, source = 'setup.py'): SetupPyResult {
  // --- install_requires ---
  const installRequiresRaw = extractSetupArgValue(text, 'install_requires')
  const installStrings = installRequiresRaw
    ? resolveSetupArg(installRequiresRaw, text)
    : []
  const installRequires = installStrings.flatMap((s) => parseRequirements(s, source))

  // --- extras_require ---
  const extrasRaw = extractSetupArgValue(text, 'extras_require')
  const extrasDict = extrasRaw ? resolveExtrasArg(extrasRaw, text) : {}

  const extrasRequire: Record<string, ParsedRequirement[]> = {}
  for (const [extra, deps] of Object.entries(extrasDict)) {
    extrasRequire[extra] = deps.flatMap((d) => parseRequirements(d, source))
  }

  return { installRequires, extrasRequire }
}

/**
 * Convenience wrapper: returns only install_requires (no extras).
 */
export function parseSetupPy(text: string, source = 'setup.py'): ParsedRequirement[] {
  return parseSetupPyFull(text, source).installRequires
}

/**
 * Returns ordered CPython minor version candidates for a given time-of-death date.
 * Candidates are in descending order (newest first), filtered to those whose
 * x.y.0 release date is at least 6 months before timeOfDeath.
 *
 * Returns ['2.7'] when Python 2 indicators are detected in the provided source text.
 */

export const CPYTHON_RELEASES: Record<string, string> = {
  '2.7': '2010-07-03',
  '3.0': '2008-12-03',
  '3.1': '2009-06-27',
  '3.2': '2011-02-20',
  '3.3': '2012-09-29',
  '3.4': '2014-03-16',
  '3.5': '2015-09-13',
  '3.6': '2016-12-23',
  '3.7': '2018-06-27',
  '3.8': '2019-10-14',
  '3.9': '2020-10-05',
  '3.10': '2021-10-04',
  '3.11': '2022-10-24',
  '3.12': '2023-10-02',
  '3.13': '2024-10-07',
}

// Python 2 detection patterns
const PRINT_STMT_RE = /^\s*print\s+[^(]/m
const EXCEPT_SYNTAX_RE = /except\s+\w+\s*,\s*\w+\s*:/m
const PY2_CLASSIFIER_RE = /Programming Language\s*::\s*Python\s*::\s*2/
const PYTHON_REQUIRES_EXCLUDES_3_RE = /python_requires\s*=\s*['"][^'"]*(?:<\s*3|==\s*2\.)/

/**
 * Check if any provided source/metadata text contains Python 2 indicators.
 */
export function detectsPython2(texts: string[]): boolean {
  for (const text of texts) {
    if (PRINT_STMT_RE.test(text)) return true
    if (EXCEPT_SYNTAX_RE.test(text)) return true
    if (PY2_CLASSIFIER_RE.test(text)) return true
    if (PYTHON_REQUIRES_EXCLUDES_3_RE.test(text)) return true
  }
  return false
}

/**
 * Returns CPython minor version candidates for the given time-of-death.
 * Pass `sourceTexts` to enable Python 2 detection.
 */
export function pythonCandidatesForDate(
  timeOfDeath: string,
  sourceTexts: string[] = [],
): string[] {
  if (detectsPython2(sourceTexts)) return ['2.7']

  const todMs = new Date(timeOfDeath).getTime()
  const sixMonthsMs = 6 * 30 * 24 * 60 * 60 * 1000 // approx 6 months in ms

  // Collect Python 3 versions (not 2.x, not 3.0-3.4 for practical purposes)
  const candidates: Array<{ version: string; releaseMs: number }> = []

  for (const [version, releaseDate] of Object.entries(CPYTHON_RELEASES)) {
    if (version.startsWith('2.')) continue // skip 2.x unless Python2 detected

    const releaseMs = new Date(releaseDate).getTime()
    if (todMs - releaseMs >= sixMonthsMs) {
      candidates.push({ version, releaseMs })
    }
  }

  // Sort descending (newest first)
  candidates.sort((a, b) => b.releaseMs - a.releaseMs)
  return candidates.map((c) => c.version)
}

import { describe, it, expect } from 'vitest'
import { pythonCandidatesForDate, detectsPython2 } from '../pythonForDate.ts'

describe('pythonCandidatesForDate', () => {
  it('returns candidates in descending order for a 2023 date', () => {
    const candidates = pythonCandidatesForDate('2023-06-01')
    // 3.11 released 2022-10-24, which is ~7 months before 2023-06-01 → included
    // 3.12 released 2023-10-02, which is after 2023-06-01 → excluded
    expect(candidates[0]).toBe('3.11')
    expect(candidates).toContain('3.10')
    expect(candidates).toContain('3.9')
    expect(candidates).not.toContain('3.12')
    expect(candidates).not.toContain('3.13')
  })

  it('returns 3.9 and earlier for a mid-2021 date', () => {
    const candidates = pythonCandidatesForDate('2021-05-01')
    // 3.9 released 2020-10-05, ~7 months before → included
    // 3.10 released 2021-10-04 → after → excluded
    expect(candidates).toContain('3.9')
    expect(candidates).not.toContain('3.10')
  })

  it('returns only 2.7 when Python 2 indicators are detected', () => {
    const py2Source = `
print "hello world"
`
    const candidates = pythonCandidatesForDate('2019-01-01', [py2Source])
    expect(candidates).toEqual(['2.7'])
  })

  it('returns only 2.7 for except X, e: syntax', () => {
    const src = 'except ValueError, e: pass'
    expect(pythonCandidatesForDate('2019-01-01', [src])).toEqual(['2.7'])
  })

  it('excludes versions whose release date is less than 6 months before TOD', () => {
    // 3.13 released 2024-10-07; date 2025-02-01 is ~4 months after → NOT eligible (< 6 months before TOD)
    // Wait: 2025-02-01 - 2024-10-07 ≈ 3.8 months → not eligible
    const candidates = pythonCandidatesForDate('2025-02-01')
    expect(candidates).not.toContain('3.13')
    expect(candidates).toContain('3.12')
  })

  it('returns 3.13 when enough time has passed', () => {
    const candidates = pythonCandidatesForDate('2025-06-01')
    // 3.13 released 2024-10-07, 2025-06-01 is ~8 months after → eligible
    expect(candidates).toContain('3.13')
  })

  it('returns empty list for very old date before any Python 3 is 6 months old', () => {
    // 2009-01-01 — 3.0 released 2008-12-03, only ~1 month old → not eligible
    const candidates = pythonCandidatesForDate('2009-01-01')
    expect(candidates).toHaveLength(0)
  })
})

describe('detectsPython2', () => {
  it('detects print statement without parentheses', () => {
    expect(detectsPython2(['print "hello"'])).toBe(true)
  })

  it('does not flag print() function', () => {
    expect(detectsPython2(['print("hello")'])).toBe(false)
  })

  it('detects except X, e: syntax', () => {
    expect(detectsPython2(['except IOError, e:'])).toBe(true)
  })

  it('detects Python 2 classifier', () => {
    expect(detectsPython2(['Programming Language :: Python :: 2'])).toBe(true)
  })

  it('detects python_requires excluding 3', () => {
    expect(detectsPython2(["python_requires='<3'"])).toBe(true)
    expect(detectsPython2(["python_requires='==2.*'"])).toBe(true)
  })

  it('returns false for clean Python 3 code', () => {
    const src = `
import os
def main():
    print("hello")
    try:
        pass
    except ValueError as e:
        raise
`
    expect(detectsPython2([src])).toBe(false)
  })
})

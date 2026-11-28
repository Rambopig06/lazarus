import { describe, it, expect } from 'vitest'
import { renderLockfile, parseLockfile } from '../kit/lockfile.ts'
import { renderDockerfile, isTwoStageViable, PINNED_UV_VERSION } from '../kit/dockerfile.ts'
import { renderResurrectionMd } from '../kit/resurrectionMd.ts'
import { buildDeathCertificate } from '../certificate.ts'
import type { ResolutionResult, ResolvedPackage } from '../types.ts'

// --- Shared fixture ---

const fixedResolved: ResolvedPackage[] = [
  { name: 'requests', version: '2.28.0', uploadTime: '2022-06-01T00:00:00', source: 'requirements.txt', yanked: false },
  { name: 'flask', version: '2.2.0', uploadTime: '2022-08-01T00:00:00', source: 'requirements.txt', yanked: false },
  { name: 'six', version: '1.16.0', uploadTime: '2021-01-01T00:00:00', source: 'requirements.txt', yanked: false },
]

const fixedResult: ResolutionResult = {
  resolved: fixedResolved,
  unresolved: [],
  pythonVersion: '3.10',
}

// --- lockfile.ts ---

describe('renderLockfile', () => {
  it('renders sorted name==version lines', () => {
    const out = renderLockfile(fixedResolved)
    const lines = out.trim().split('\n')
    expect(lines).toContain('flask==2.2.0')
    expect(lines).toContain('requests==2.28.0')
    expect(lines).toContain('six==1.16.0')
    // sorted alphabetically
    expect(lines[0]).toBe('flask==2.2.0')
  })

  it('handles empty input', () => {
    expect(renderLockfile([])).toBe('')
  })
})

describe('parseLockfile', () => {
  it('parses rendered lockfile back to entries', () => {
    const text = renderLockfile(fixedResolved)
    const entries = parseLockfile(text)
    expect(entries).toHaveLength(3)
    const names = entries.map((e) => e.name)
    expect(names).toContain('requests')
    expect(names).toContain('flask')
    expect(names).toContain('six')
  })

  it('handles empty text', () => {
    expect(parseLockfile('')).toEqual([])
  })

  it('skips comment lines', () => {
    const text = '# comment\nrequests==2.28.0\n'
    const entries = parseLockfile(text)
    expect(entries).toHaveLength(1)
    expect(entries[0]?.name).toBe('requests')
  })
})

// --- dockerfile.ts ---

describe('isTwoStageViable', () => {
  it('returns true for Python 3.8+', () => {
    expect(isTwoStageViable('3.8')).toBe(true)
    expect(isTwoStageViable('3.11')).toBe(true)
    expect(isTwoStageViable('3.9')).toBe(true)
  })

  it('returns false for Python 2.7', () => {
    expect(isTwoStageViable('2.7')).toBe(false)
  })

  it('returns false for Python 3.7', () => {
    expect(isTwoStageViable('3.7')).toBe(false)
  })
})

describe('renderDockerfile', () => {
  it('generates two-stage Dockerfile for Python 3.10', () => {
    const { dockerfile, strategy } = renderDockerfile('3.10', '2022-09-01T00:00:00')
    expect(strategy).toBe('two-stage')
    expect(dockerfile).toContain(`ghcr.io/astral-sh/uv:${PINNED_UV_VERSION}`)
    expect(dockerfile).toContain('uv pip compile')
    expect(dockerfile).toContain('--exclude-newer 2022-09-01')
    expect(dockerfile).toContain('--python-version 3.10')
    expect(dockerfile).toContain('python:3.10-slim')
    expect(dockerfile).toContain('pip install --no-deps -r requirements.lock.txt')
    // Both stages use the same Python version
    expect(dockerfile.match(/FROM python:3\.10-slim/g)).toHaveLength(2)
  })

  it('generates single-stage fallback for Python 2.7', () => {
    const { dockerfile, strategy } = renderDockerfile('2.7', '2015-01-01T00:00:00')
    expect(strategy).toBe('single-stage-fallback')
    expect(dockerfile).toContain('python:2.7-slim')
    expect(dockerfile).not.toContain('uv')
    expect(dockerfile).toContain('pip install -r requirements.lock.txt')
    expect(dockerfile).not.toContain('--no-index')
  })

  it('generates single-stage fallback for Python 3.7', () => {
    const { strategy } = renderDockerfile('3.7', '2019-01-01T00:00:00')
    expect(strategy).toBe('single-stage-fallback')
  })
})

// --- resurrectionMd.ts ---

describe('renderResurrectionMd', () => {
  it('includes repo URL and time of death', () => {
    const md = renderResurrectionMd(
      'https://github.com/owner/repo',
      '2022-09-01T00:00:00',
      fixedResult,
      'two-stage',
    )
    expect(md).toContain('https://github.com/owner/repo')
    expect(md).toContain('2022-09-01')
    expect(md).toContain('3.10')
  })

  it('includes uv one-liner with --exclude-newer', () => {
    const md = renderResurrectionMd(
      'https://github.com/owner/repo',
      '2022-09-01T00:00:00',
      fixedResult,
      'two-stage',
    )
    expect(md).toContain('uv pip install --system --exclude-newer 2022-09-01 -r requirements.lock.txt')
  })

  it('uses a plain pip one-liner for single-stage fallback', () => {
    const result27: ResolutionResult = { ...fixedResult, pythonVersion: '2.7' }
    const md = renderResurrectionMd(
      'https://github.com/owner/repo',
      '2015-01-01T00:00:00',
      result27,
      'single-stage-fallback',
    )
    expect(md).toContain('pip install -r requirements.lock.txt')
    expect(md).not.toContain('uv pip install')
  })

  it('includes pip fallback warning', () => {
    const md = renderResurrectionMd(
      'https://github.com/owner/repo',
      '2022-09-01T00:00:00',
      fixedResult,
      'two-stage',
    )
    expect(md).toContain('pip')
    expect(md).toContain('does NOT apply the date cut-off')
  })
})

// --- certificate.ts ---

describe('buildDeathCertificate', () => {
  it('returns high confidence for empty unresolved', () => {
    const cert = buildDeathCertificate(fixedResult, 'two-stage')
    expect(cert.overallConfidence).toBe('high')
    // system lib check: none of the fixed packages are system libs
    expect(cert.items).toHaveLength(0)
  })

  it('returns low confidence when blockers exist', () => {
    const result: ResolutionResult = {
      resolved: [],
      unresolved: [{ name: 'badpkg', reason: 'not-on-pypi', detail: 'Not on PyPI' }],
      pythonVersion: '3.10',
    }
    const cert = buildDeathCertificate(result, 'two-stage')
    expect(cert.overallConfidence).toBe('low')
    expect(cert.items[0]?.severity).toBe('blocker')
  })

  it('maps pinned-version-yanked to warning severity', () => {
    const result: ResolutionResult = {
      resolved: [],
      unresolved: [{ name: 'pkg', reason: 'pinned-version-yanked', detail: 'yanked' }],
      pythonVersion: '3.10',
    }
    const cert = buildDeathCertificate(result, 'two-stage')
    expect(cert.items[0]?.severity).toBe('warning')
    expect(cert.overallConfidence).toBe('medium')
  })

  it('adds system-library-dependency warning for psycopg2', () => {
    const result: ResolutionResult = {
      resolved: [
        { name: 'psycopg2', version: '2.9.0', uploadTime: '2021-01-01T00:00:00', source: 'req', yanked: false },
      ],
      unresolved: [],
      pythonVersion: '3.10',
    }
    const cert = buildDeathCertificate(result, 'two-stage')
    const sysItem = cert.items.find((i) => i.reason === 'system-library-dependency')
    expect(sysItem).toBeDefined()
    expect(sysItem?.severity).toBe('warning')
  })

  it('adds single-stage-fallback warning', () => {
    const cert = buildDeathCertificate(fixedResult, 'single-stage-fallback')
    const item = cert.items.find((i) => i.reason === 'single-stage-fallback')
    expect(item).toBeDefined()
    expect(item?.severity).toBe('warning')
  })
})

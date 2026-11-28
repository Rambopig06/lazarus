import { describe, it, expect, beforeEach } from 'vitest'
import { resolveAtDate, satisfiesSpecifier } from '../resolveAtDate.ts'
import { clearCache } from '../pypiClient.ts'
import type { ParsedRequirement } from '../types.ts'

// --- satisfiesSpecifier tests ---

describe('satisfiesSpecifier', () => {
  it('passes null specifier (unconstrained)', () => {
    expect(satisfiesSpecifier('1.2.3', null)).toBe(true)
  })
  it('handles ==', () => {
    expect(satisfiesSpecifier('1.2.3', '==1.2.3')).toBe(true)
    expect(satisfiesSpecifier('1.2.4', '==1.2.3')).toBe(false)
  })
  it('handles >=', () => {
    expect(satisfiesSpecifier('2.0', '>=1.0')).toBe(true)
    expect(satisfiesSpecifier('0.9', '>=1.0')).toBe(false)
  })
  it('handles <', () => {
    expect(satisfiesSpecifier('1.9', '<2.0')).toBe(true)
    expect(satisfiesSpecifier('2.0', '<2.0')).toBe(false)
  })
  it('handles combined >=,<', () => {
    expect(satisfiesSpecifier('1.5', '>=1.0,<2.0')).toBe(true)
    expect(satisfiesSpecifier('2.0', '>=1.0,<2.0')).toBe(false)
  })
  it('handles wildcard ==1.2.*', () => {
    expect(satisfiesSpecifier('1.2.3', '==1.2.*')).toBe(true)
    expect(satisfiesSpecifier('1.3.0', '==1.2.*')).toBe(false)
  })
})

// --- Mock PyPI fetch factory ---

interface MockRelease {
  version: string
  uploadTime: string
  yanked?: boolean
  requiresPython?: string
  hasWheel?: boolean
  hasSdist?: boolean
}

function makePyPIResponse(name: string, releases: MockRelease[]): object {
  const releasesObj: Record<string, Array<{ upload_time: string; yanked: boolean; filename: string; packagetype: string }>> = {}
  for (const r of releases) {
    releasesObj[r.version] = [
      {
        upload_time: r.uploadTime,
        yanked: r.yanked ?? false,
        filename: (r.hasWheel ?? true) ? `${name}-${r.version}-py3-none-any.whl` : `${name}-${r.version}.tar.gz`,
        packagetype: (r.hasWheel ?? true) ? 'bdist_wheel' : 'sdist',
      },
    ]
  }
  return {
    info: {
      name,
      requires_python: releases[0]?.requiresPython ?? null,
    },
    releases: releasesObj,
  }
}

function makeMockFetch(packages: Record<string, MockRelease[]>): typeof fetch {
  return async (url: string | URL | Request) => {
    const urlStr = String(url)
    for (const [name, releases] of Object.entries(packages)) {
      const encodedName = encodeURIComponent(name)
      if (urlStr.includes(`/pypi/${encodedName}/json`) || urlStr.includes(`/pypi/${name}/json`)) {
        return {
          ok: true,
          status: 200,
          json: async () => makePyPIResponse(name, releases),
        } as unknown as Response
      }
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ message: 'Not Found' }),
    } as unknown as Response
  }
}

// --- resolveAtDate tests ---

beforeEach(() => {
  clearCache()
})

describe('resolveAtDate', () => {
  it('resolves unconstrained package to newest eligible release', async () => {
    const reqs: ParsedRequirement[] = [
      { name: 'requests', specifier: null, source: 'requirements.txt' },
    ]
    const f = makeMockFetch({
      requests: [
        { version: '2.28.0', uploadTime: '2022-06-01T00:00:00' },
        { version: '2.27.0', uploadTime: '2022-01-01T00:00:00' },
        { version: '2.26.0', uploadTime: '2021-10-01T00:00:00' },
      ],
    })
    const result = await resolveAtDate(reqs, '2022-07-01', [], f)
    expect(result.resolved).toHaveLength(1)
    expect(result.resolved[0]?.version).toBe('2.28.0')
    expect(result.unresolved).toHaveLength(0)
  })

  it('preserves exact pin when non-yanked and within date', async () => {
    const reqs: ParsedRequirement[] = [
      { name: 'flask', specifier: '==2.0.1', source: 'requirements.txt' },
    ]
    const f = makeMockFetch({
      flask: [
        { version: '2.0.1', uploadTime: '2021-05-01T00:00:00' },
        { version: '2.1.0', uploadTime: '2022-01-01T00:00:00' },
      ],
    })
    const result = await resolveAtDate(reqs, '2022-07-01', [], f)
    expect(result.resolved[0]?.version).toBe('2.0.1')
  })

  it('records did-not-exist-yet when no release before TOD', async () => {
    const reqs: ParsedRequirement[] = [
      { name: 'newpkg', specifier: null, source: 'requirements.txt' },
    ]
    const f = makeMockFetch({
      newpkg: [
        { version: '1.0.0', uploadTime: '2023-01-01T00:00:00' },
      ],
    })
    const result = await resolveAtDate(reqs, '2022-01-01', [], f)
    expect(result.unresolved).toHaveLength(1)
    expect(result.unresolved[0]?.reason).toBe('did-not-exist-yet')
  })

  it('records only-yanked when all releases before TOD are yanked', async () => {
    const reqs: ParsedRequirement[] = [
      { name: 'badpkg', specifier: null, source: 'requirements.txt' },
    ]
    const f = makeMockFetch({
      badpkg: [
        { version: '1.0.0', uploadTime: '2021-01-01T00:00:00', yanked: true },
        { version: '0.9.0', uploadTime: '2020-01-01T00:00:00', yanked: true },
      ],
    })
    const result = await resolveAtDate(reqs, '2022-01-01', [], f)
    expect(result.unresolved).toHaveLength(1)
    expect(result.unresolved[0]?.reason).toBe('only-yanked')
  })

  it('records not-on-pypi for packages not found', async () => {
    const reqs: ParsedRequirement[] = [
      { name: 'nonexistent', specifier: null, source: 'requirements.txt' },
    ]
    const f = makeMockFetch({}) // empty → 404
    const result = await resolveAtDate(reqs, '2022-01-01', [], f)
    expect(result.unresolved).toHaveLength(1)
    expect(result.unresolved[0]?.reason).toBe('not-on-pypi')
  })

  it('records pinned-version-yanked when pinned version is yanked', async () => {
    const reqs: ParsedRequirement[] = [
      { name: 'pkg', specifier: '==1.0.0', source: 'requirements.txt' },
    ]
    const f = makeMockFetch({
      pkg: [
        { version: '1.0.0', uploadTime: '2021-01-01T00:00:00', yanked: true },
        { version: '1.0.1', uploadTime: '2021-02-01T00:00:00' },
      ],
    })
    const result = await resolveAtDate(reqs, '2022-01-01', [], f)
    expect(result.unresolved[0]?.reason).toBe('pinned-version-yanked')
  })

  it('resolves range specifier to newest eligible within range', async () => {
    const reqs: ParsedRequirement[] = [
      { name: 'django', specifier: '>=2.0,<3.0', source: 'requirements.txt' },
    ]
    const f = makeMockFetch({
      django: [
        { version: '2.2.0', uploadTime: '2019-04-01T00:00:00' },
        { version: '2.1.0', uploadTime: '2018-08-01T00:00:00' },
        { version: '3.0.0', uploadTime: '2019-12-01T00:00:00' },
      ],
    })
    const result = await resolveAtDate(reqs, '2020-01-01', [], f)
    expect(result.resolved[0]?.version).toBe('2.2.0')
  })

  it('selects candidate with fewest failures when no perfect match', async () => {
    // Use a date where we have few Python candidates
    const reqs: ParsedRequirement[] = [
      { name: 'pkg1', specifier: null, source: 'req.txt' },
      { name: 'missing', specifier: null, source: 'req.txt' },
    ]
    const f = makeMockFetch({
      pkg1: [{ version: '1.0.0', uploadTime: '2020-01-01T00:00:00' }],
      // missing → 404
    })
    const result = await resolveAtDate(reqs, '2022-01-01', [], f)
    // 1 resolved, 1 unresolved (not-on-pypi)
    expect(result.resolved).toHaveLength(1)
    expect(result.unresolved).toHaveLength(1)
  })
})

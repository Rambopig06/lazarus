import { describe, it, expect, beforeEach } from 'vitest'
import { parsePyPIResponse, clearCache, fetchPyPIData } from '../pypiClient.ts'

beforeEach(() => clearCache())

describe('parsePyPIResponse — per-release requires_python', () => {
  it('uses per-file requires_python, not info.requires_python', () => {
    // Simulate a package where old releases had no requires_python,
    // but the latest release (reflected in info) requires >=3.11.
    const json = {
      info: { name: 'sqlalchemy', requires_python: '>=3.11' },
      releases: {
        '1.2.19': [
          {
            upload_time: '2019-04-15T00:00:00',
            yanked: false,
            filename: 'SQLAlchemy-1.2.19.tar.gz',
            packagetype: 'sdist',
            requires_python: null,          // old release: no requirement
          },
        ],
        '2.0.0': [
          {
            upload_time: '2023-01-26T00:00:00',
            yanked: false,
            filename: 'SQLAlchemy-2.0.0-py3-none-any.whl',
            packagetype: 'bdist_wheel',
            requires_python: '>=3.7',       // newer release has a requirement
          },
        ],
      },
    }

    const data = parsePyPIResponse(json)

    const old = data.releases.find((r) => r.version === '1.2.19')
    const newer = data.releases.find((r) => r.version === '2.0.0')

    // Old release must NOT inherit the latest info.requires_python (>=3.11)
    expect(old?.requiresPython).toBeUndefined()
    // Newer release uses its own file's requires_python
    expect(newer?.requiresPython).toBe('>=3.7')
  })

  it('picks the first non-empty requires_python across multiple files in a release', () => {
    const json = {
      info: { name: 'mypkg' },
      releases: {
        '1.0.0': [
          {
            upload_time: '2021-01-01T00:00:00',
            yanked: false,
            filename: 'mypkg-1.0.0.tar.gz',
            packagetype: 'sdist',
            requires_python: null,         // sdist has no value
          },
          {
            upload_time: '2021-01-01T00:00:00',
            yanked: false,
            filename: 'mypkg-1.0.0-py3-none-any.whl',
            packagetype: 'bdist_wheel',
            requires_python: '>=3.8',      // wheel has the value
          },
        ],
      },
    }

    const data = parsePyPIResponse(json)
    expect(data.releases[0]?.requiresPython).toBe('>=3.8')
  })

  it('returns undefined when no file in the release has requires_python', () => {
    const json = {
      info: { name: 'oldpkg' },
      releases: {
        '0.1.0': [
          {
            upload_time: '2015-06-01T00:00:00',
            yanked: false,
            filename: 'oldpkg-0.1.0.tar.gz',
            packagetype: 'sdist',
            requires_python: null,
          },
        ],
      },
    }

    const data = parsePyPIResponse(json)
    expect(data.releases[0]?.requiresPython).toBeUndefined()
  })
})

describe('fetchPyPIData — requires_python sourced per-release', () => {
  it('resolves old releases without requires_python even when latest has one', async () => {
    const mockFetch: typeof fetch = async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          info: { name: 'sqlalchemy', requires_python: '>=3.11' },
          releases: {
            '1.2.19': [
              {
                upload_time: '2019-04-15T00:00:00',
                yanked: false,
                filename: 'SQLAlchemy-1.2.19.tar.gz',
                packagetype: 'sdist',
                requires_python: null,
              },
            ],
          },
        }),
      }) as unknown as Response

    const data = await fetchPyPIData('sqlalchemy', mockFetch)
    const rel = data.releases.find((r) => r.version === '1.2.19')
    expect(rel?.requiresPython).toBeUndefined()
  })
})

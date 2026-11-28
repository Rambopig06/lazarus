import { describe, it, expect } from 'vitest'
import {
  parseGithubUrl,
  fetchRepoInfo,
  fetchCommit,
  fetchTree,
  resolveRepoMeta,
} from '../githubClient.ts'

// --- URL validation ---

describe('parseGithubUrl', () => {
  it('parses a bare repo URL', () => {
    const r = parseGithubUrl('https://github.com/kennethreitz/records')
    expect(r).toEqual({ owner: 'kennethreitz', repo: 'records', ref: undefined })
  })

  it('parses a URL with a branch ref via /tree/', () => {
    const r = parseGithubUrl('https://github.com/kennethreitz/records/tree/main')
    expect(r).toEqual({ owner: 'kennethreitz', repo: 'records', ref: 'main' })
  })

  it('parses a URL with trailing slash', () => {
    const r = parseGithubUrl('https://github.com/owner/repo/')
    expect(r.owner).toBe('owner')
    expect(r.repo).toBe('repo')
  })

  it('throws ValidationError for a non-GitHub URL', () => {
    expect(() => parseGithubUrl('https://gitlab.com/owner/repo')).toThrowError()
    try {
      parseGithubUrl('not-a-url')
    } catch (e) {
      expect((e as { kind: string }).kind).toBe('ValidationError')
    }
  })

  it('throws ValidationError for a plain github.com URL', () => {
    expect(() => parseGithubUrl('https://github.com')).toThrowError()
  })
})

// --- Mock fetch helpers ---

function mockFetch(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): typeof fetch {
  return async () =>
    ({
      ok: status >= 200 && status < 300,
      status,
      headers: {
        get: (key: string) => headers[key] ?? null,
      },
      json: async () => body,
      text: async () => JSON.stringify(body),
    }) as unknown as Response
}

// --- fetchRepoInfo ---

describe('fetchRepoInfo', () => {
  it('returns defaultBranch and rateLimitRemaining', async () => {
    const f = mockFetch(200, { default_branch: 'main' }, { 'X-RateLimit-Remaining': '55' })
    const result = await fetchRepoInfo('owner', 'repo', undefined, f)
    expect(result.defaultBranch).toBe('main')
    expect(result.rateLimitRemaining).toBe(55)
  })

  it('throws GithubNotFoundError on 404', async () => {
    const f = mockFetch(404, {}, {})
    await expect(fetchRepoInfo('owner', 'repo', undefined, f)).rejects.toMatchObject({
      kind: 'GithubNotFoundError',
    })
  })

  it('throws GithubRateLimitError on 403', async () => {
    const f = mockFetch(403, {}, { 'X-RateLimit-Reset': '1700000000' })
    await expect(fetchRepoInfo('owner', 'repo', undefined, f)).rejects.toMatchObject({
      kind: 'GithubRateLimitError',
    })
  })

  it('throws GithubRateLimitError on 429', async () => {
    const f = mockFetch(429, {}, { 'X-RateLimit-Reset': '1700000000' })
    await expect(fetchRepoInfo('owner', 'repo', undefined, f)).rejects.toMatchObject({
      kind: 'GithubRateLimitError',
    })
  })

  it('attaches Authorization header when token provided', async () => {
    let capturedHeaders: Record<string, string> = {}
    const f: typeof fetch = async (_url, init) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ default_branch: 'main' }),
      } as unknown as Response
    }
    await fetchRepoInfo('owner', 'repo', 'my-token', f)
    expect(capturedHeaders['Authorization']).toBe('Bearer my-token')
  })
})

// --- fetchCommit ---

describe('fetchCommit', () => {
  it('returns sha, date, and rateLimitRemaining', async () => {
    const f = mockFetch(
      200,
      { sha: 'abc123', commit: { committer: { date: '2023-01-15T10:00:00Z' } } },
      { 'X-RateLimit-Remaining': '42' },
    )
    const result = await fetchCommit('owner', 'repo', 'main', undefined, f)
    expect(result.sha).toBe('abc123')
    expect(result.date).toBe('2023-01-15T10:00:00Z')
    expect(result.rateLimitRemaining).toBe(42)
  })
})

// --- fetchTree ---

describe('fetchTree', () => {
  it('returns tree items and truncated flag', async () => {
    const f = mockFetch(
      200,
      {
        tree: [
          { path: 'requirements.txt', type: 'blob', sha: 'sha1' },
          { path: 'src', type: 'tree', sha: 'sha2' },
        ],
        truncated: false,
      },
      {},
    )
    const result = await fetchTree('owner', 'repo', 'treeSha', undefined, f)
    expect(result.items).toHaveLength(2)
    expect(result.items[0]?.path).toBe('requirements.txt')
    expect(result.truncated).toBe(false)
  })

  it('reports truncated: true', async () => {
    const f = mockFetch(200, { tree: [], truncated: true }, {})
    const result = await fetchTree('owner', 'repo', 'treeSha', undefined, f)
    expect(result.truncated).toBe(true)
  })
})

// --- resolveRepoMeta ---

describe('resolveRepoMeta', () => {
  it('uses overrideDate instead of commit date', async () => {
    let callCount = 0
    const f: typeof fetch = async (url) => {
      callCount++
      const urlStr = String(url)
      if (urlStr.includes('/repos/owner/repo') && !urlStr.includes('/commits/')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => ({ default_branch: 'main' }),
        } as unknown as Response
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          sha: 'deadbeef',
          commit: { committer: { date: '2022-01-01T00:00:00Z' } },
        }),
      } as unknown as Response
    }
    const { meta } = await resolveRepoMeta(
      'https://github.com/owner/repo',
      { overrideDate: '2021-06-01' },
      f,
    )
    expect(meta.timeOfDeath).toBe('2021-06-01')
    expect(callCount).toBeLessThanOrEqual(3)
  })

  it('uses commit date when no overrideDate', async () => {
    const f: typeof fetch = async (url) => {
      const urlStr = String(url)
      if (urlStr.includes('/repos/owner/repo') && !urlStr.includes('/commits/')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => ({ default_branch: 'main' }),
        } as unknown as Response
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          sha: 'deadbeef',
          commit: { committer: { date: '2022-05-10T12:00:00Z' } },
        }),
      } as unknown as Response
    }
    const { meta } = await resolveRepoMeta('https://github.com/owner/repo', {}, f)
    expect(meta.timeOfDeath).toBe('2022-05-10T12:00:00Z')
    expect(meta.owner).toBe('owner')
    expect(meta.repo).toBe('repo')
    expect(meta.headSha).toBe('deadbeef')
  })
})

/**
 * Offline integration smoke tests: run the full pipeline against the fixture repos in /examples.
 * GitHub and PyPI are served from local files by a fake fetch — no network.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { runPipeline } from '../pipeline.ts'
import { parseLockfile } from '../kit/lockfile.ts'
import { clearCache } from '../pypiClient.ts'

interface Fixture {
  owner: string
  repo: string
  sha: string
  commitDate: string
  pypi: Record<string, Array<{ version: string; upload_time: string; yanked?: boolean; requires_python?: string }>>
  expectedLock: Record<string, string>
}

const EXAMPLES = resolve(__dirname, '../../../examples')

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'X-RateLimit-Remaining': '59' },
  })
}

function offlineFetch(example: string): { fetch: typeof fetch; fixture: Fixture; calls: string[] } {
  const base = join(EXAMPLES, example)
  const fixture = JSON.parse(readFileSync(join(base, 'fixture.json'), 'utf8')) as Fixture
  const repoDir = join(base, 'repo')
  const files = walk(repoDir).map((p) => relative(repoDir, p))
  const { owner, repo, sha } = fixture
  const calls: string[] = []

  const fake = (async (input: RequestInfo | URL) => {
    const url = String(input)
    calls.push(url)
    const gh = `https://api.github.com/repos/${owner}/${repo}`
    if (url === gh) return json({ default_branch: 'main' })
    if (url === `${gh}/commits/main`) {
      return json({ sha, commit: { committer: { date: fixture.commitDate }, author: { date: fixture.commitDate } } })
    }
    if (url.startsWith(`${gh}/git/trees/${sha}`)) {
      return json({
        sha,
        truncated: false,
        tree: files.map((path) => ({ path, type: 'blob', sha: '0' })),
      })
    }
    const rawPrefix = `https://raw.githubusercontent.com/${owner}/${repo}/${sha}/`
    if (url.startsWith(rawPrefix)) {
      const path = decodeURIComponent(url.slice(rawPrefix.length))
      return files.includes(path)
        ? new Response(readFileSync(join(repoDir, path), 'utf8'), { status: 200 })
        : new Response('missing', { status: 404 })
    }
    const pypi = /^https:\/\/pypi\.org\/pypi\/([^/]+)\/json$/.exec(url)
    if (pypi) {
      const name = decodeURIComponent(pypi[1]!)
      const key = Object.keys(fixture.pypi).find((k) => k.toLowerCase() === name.toLowerCase())
      if (!key) return new Response('not found', { status: 404 })
      return json({
        info: { name: key, requires_python: null },
        releases: Object.fromEntries(
          fixture.pypi[key]!.map((r) => [
            r.version,
            [
              {
                upload_time: r.upload_time,
                yanked: r.yanked ?? false,
                filename: `${key}-${r.version}.tar.gz`,
                packagetype: 'sdist',
                requires_python: r.requires_python ?? null,
              },
            ],
          ]),
        ),
      })
    }
    throw new Error(`Unexpected request in offline test: ${url}`)
  }) as typeof fetch

  return { fetch: fake, fixture, calls }
}

beforeEach(() => clearCache())

for (const example of ['with-requirements', 'import-scan-only']) {
  describe(`integration: examples/${example}`, () => {
    it('produces a consistent kit and certificate fully offline', async () => {
      const { fetch, fixture, calls } = offlineFetch(example)
      const result = await runPipeline({ url: `https://github.com/${fixture.owner}/${fixture.repo}` }, fetch)

      // Stage 1
      expect(result.meta.timeOfDeath).toBe(fixture.commitDate)
      expect(result.meta.headSha).toBe(fixture.sha)

      // Stage 3/4: the lock matches what existed on the day it died
      const lock = Object.fromEntries(parseLockfile(result.kit.lockfile).map((e) => [e.name, e.version]))
      expect(lock).toEqual(fixture.expectedLock)

      // Kit is internally consistent
      expect(result.kit.dockerfile).toContain(`FROM python:${result.pythonVersion}-slim`)
      expect(result.kit.dockerfile).toContain('requirements.lock.txt')
      expect(result.kit.resurrectionMd).toContain(fixture.commitDate.slice(0, 10))
      expect(result.resolvedCount).toBe(Object.keys(fixture.expectedLock).length)

      // Stage 5: nothing blocks this one
      expect(result.certificate.items.filter((i) => i.severity === 'blocker')).toEqual([])

      // Only the fake GitHub/PyPI endpoints were touched
      expect(calls.every((u) => /api\.github\.com|raw\.githubusercontent\.com|pypi\.org/.test(u))).toBe(true)
    })

    it('is deterministic: identical inputs give identical outputs', async () => {
      const a = offlineFetch(example)
      const r1 = await runPipeline({ url: `https://github.com/${a.fixture.owner}/${a.fixture.repo}` }, a.fetch)
      clearCache()
      const b = offlineFetch(example)
      const r2 = await runPipeline({ url: `https://github.com/${b.fixture.owner}/${b.fixture.repo}` }, b.fetch)
      expect(r2.kit).toEqual(r1.kit)
      expect(r2.certificate).toEqual(r1.certificate)
    })
  })
}

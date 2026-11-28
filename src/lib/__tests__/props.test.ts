import { describe, it, expect, beforeEach } from 'vitest'
import fc from 'fast-check'
import { resolveAtDate } from '../resolveAtDate.ts'
import { renderLockfile, parseLockfile } from '../kit/lockfile.ts'
import { parseRequirements } from '../parsers/requirements.ts'
import { parseSetupPy } from '../parsers/setupPy.ts'
import { parseSetupCfg } from '../parsers/setupCfg.ts'
import { parsePyproject } from '../parsers/pyproject.ts'
import { parsePipfile } from '../parsers/pipfile.ts'
import { parseEnvironmentYml } from '../parsers/environmentYml.ts'
import { clearCache, fetchPyPIData } from '../pypiClient.ts'
import type { ParsedRequirement, ResolvedPackage } from '../types.ts'

const RUNS = { numRuns: 100 }

// ---------- generators ----------

const pkgName = fc
  .tuple(
    fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'),
    fc.stringMatching(/^[a-z0-9]{1,8}$/),
  )
  .map(([a, b]) => `${a}${b}`)

const version = fc
  .tuple(fc.nat(30), fc.nat(30), fc.nat(30))
  .map(([a, b, c]) => `${a}.${b}.${c}`)

/** ISO timestamp between 2016 and 2024, without a timezone suffix (PyPI style) */
const uploadTime = fc
  .integer({ min: Date.UTC(2016, 0, 1), max: Date.UTC(2024, 11, 31) })
  .map((ms) => new Date(ms).toISOString().slice(0, 19))

const specifier = fc.oneof(
  fc.constant(null),
  version.map((v) => `==${v}`),
  version.map((v) => `>=${v}`),
)

interface FakeRelease {
  version: string
  uploadTime: string
  yanked: boolean
}

/** A fake PyPI index: package name -> releases */
const fakeIndex = fc.dictionary(
  pkgName,
  fc.uniqueArray(
    fc.record({ version, uploadTime, yanked: fc.constantFrom(false, false, false, false, false, true) }),
    { minLength: 1, maxLength: 8, selector: (r) => r.version },
  ),
  { minKeys: 1, maxKeys: 6 },
)

function pypiJson(name: string, releases: FakeRelease[]) {
  return {
    info: { name, requires_python: null },
    releases: Object.fromEntries(
      releases.map((r) => [
        r.version,
        [
          {
            upload_time: r.uploadTime,
            yanked: r.yanked,
            filename: `${name}-${r.version}-py3-none-any.whl`,
            packagetype: 'bdist_wheel',
            requires_python: null,
          },
        ],
      ]),
    ),
  }
}

function fakeFetch(index: Record<string, FakeRelease[]>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input)
    const m = /pypi\.org\/pypi\/([^/]+)\/json/.exec(url)
    const name = m ? decodeURIComponent(m[1]!) : ''
    const releases = index[name]
    if (!releases) return new Response('not found', { status: 404 })
    return new Response(JSON.stringify(pypiJson(name, releases)), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
}

beforeEach(() => clearCache())

// ---------- Property 1 ----------

describe('Feature: time-travel-resurrection, Property 1: Time-Travel Invariant', () => {
  it('never resolves a release uploaded after the time of death', async () => {
    await fc.assert(
      fc.asyncProperty(fakeIndex, uploadTime, async (index, tod) => {
        clearCache()
        const reqs: ParsedRequirement[] = Object.keys(index).map((name) => ({
          name,
          specifier: null,
          source: 'requirements.txt',
        }))
        const result = await resolveAtDate(reqs, tod, [], fakeFetch(index))
        for (const pkg of result.resolved) {
          expect(pkg.uploadTime <= tod).toBe(true)
          expect(pkg.yanked).toBe(false)
        }
        // every requirement is accounted for exactly once
        expect(result.resolved.length + result.unresolved.length).toBe(reqs.length)
      }),
      RUNS,
    )
  })
})

// ---------- Property 2 ----------

describe('Feature: time-travel-resurrection, Property 2: Exact-Pin Preservation', () => {
  it('keeps exact pins that existed and were not yanked', async () => {
    await fc.assert(
      fc.asyncProperty(fakeIndex, async (index) => {
        clearCache()
        const tod = '2025-06-01T00:00:00'
        // pin each package to one of its non-yanked releases (if any)
        const reqs: ParsedRequirement[] = []
        const expected = new Map<string, string>()
        for (const [name, releases] of Object.entries(index)) {
          const ok = releases.find((r) => !r.yanked)
          if (!ok) continue
          reqs.push({ name, specifier: `==${ok.version}`, source: 'requirements.txt' })
          expected.set(name, ok.version)
        }
        const result = await resolveAtDate(reqs, tod, [], fakeFetch(index))
        for (const pkg of result.resolved) {
          expect(pkg.version).toBe(expected.get(pkg.name))
        }
        expect(result.resolved.length).toBe(expected.size)
      }),
      RUNS,
    )
  })
})

// ---------- Property 3 ----------

describe('Feature: time-travel-resurrection, Property 3: Lock-File Round-Trip', () => {
  it('parseLockfile(renderLockfile(x)) preserves every name==version pair', () => {
    const resolvedPkgs = fc.uniqueArray(
      fc.record({ name: pkgName, version, uploadTime }),
      { maxLength: 20, selector: (p) => p.name },
    )
    fc.assert(
      fc.property(resolvedPkgs, (pkgs) => {
        const resolved: ResolvedPackage[] = pkgs.map((p) => ({
          ...p,
          source: 'requirements.txt',
          yanked: false,
        }))
        const parsed = parseLockfile(renderLockfile(resolved))
        const asSet = (xs: { name: string; version: string }[]) =>
          new Set(xs.map((x) => `${x.name}==${x.version}`))
        expect(asSet(parsed)).toEqual(asSet(resolved))
      }),
      RUNS,
    )
  })
})

// ---------- Property 4 ----------

type Req = { name: string; specifier: string | null }

const spec = (r: Req) => `${r.name}${r.specifier ?? ''}`

const FORMATS: Array<{
  file: string
  render: (reqs: Req[]) => string
  parse: (text: string) => ParsedRequirement[]
}> = [
  {
    file: 'requirements.txt',
    render: (reqs) => '# deps\n' + reqs.map(spec).join('\n') + '\n',
    parse: (t) => parseRequirements(t),
  },
  {
    file: 'setup.py',
    render: (reqs) =>
      `from setuptools import setup\nsetup(\n    name="x",\n    install_requires=[${reqs
        .map((r) => `"${spec(r)}"`)
        .join(', ')}],\n)\n`,
    parse: (t) => parseSetupPy(t),
  },
  {
    file: 'setup.cfg',
    render: (reqs) =>
      `[metadata]\nname = x\n\n[options]\ninstall_requires =\n${reqs
        .map((r) => `    ${spec(r)}`)
        .join('\n')}\n`,
    parse: (t) => parseSetupCfg(t),
  },
  {
    file: 'pyproject.toml',
    render: (reqs) =>
      `[project]\nname = "x"\ndependencies = [\n${reqs
        .map((r) => `  "${spec(r)}",`)
        .join('\n')}\n]\n`,
    parse: (t) => parsePyproject(t),
  },
  {
    file: 'Pipfile',
    render: (reqs) =>
      `[packages]\n${reqs.map((r) => `${r.name} = "${r.specifier ?? '*'}"`).join('\n')}\n`,
    parse: (t) => parsePipfile(t),
  },
  {
    file: 'environment.yml',
    render: (reqs) =>
      `name: x\ndependencies:\n  - python=3.8\n  - pip:\n${reqs
        .map((r) => `    - ${spec(r)}`)
        .join('\n')}\n`,
    parse: (t) => parseEnvironmentYml(t),
  },
]

describe('Feature: time-travel-resurrection, Property 4: Parser Round-Trip', () => {
  const reqList = fc.uniqueArray(fc.record({ name: pkgName, specifier }), {
    minLength: 1,
    maxLength: 12,
    selector: (r) => r.name,
  })

  for (const fmt of FORMATS) {
    it(`${fmt.file}: render then parse returns the same requirements`, () => {
      fc.assert(
        fc.property(reqList, (reqs) => {
          const parsed = fmt.parse(fmt.render(reqs))
          const norm = (xs: Req[]) =>
            new Set(xs.map((x) => `${x.name.toLowerCase()}|${x.specifier ?? ''}`))
          expect(norm(parsed)).toEqual(norm(reqs))
        }),
        RUNS,
      )
    })
  }
})

// ---------- Property 5 ----------

describe('Feature: time-travel-resurrection, Property 5: Concurrency Limit', () => {
  it('never has more than 6 PyPI requests in flight', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(pkgName, { minLength: 7, maxLength: 25 }),
        fc.array(fc.nat(5), { minLength: 25, maxLength: 25 }),
        async (names, delays) => {
          clearCache()
          let inFlight = 0
          let peak = 0
          let i = 0
          const slowFetch = (async (input: RequestInfo | URL) => {
            inFlight++
            peak = Math.max(peak, inFlight)
            const delay = delays[i++ % delays.length]!
            await new Promise((r) => setTimeout(r, delay))
            inFlight--
            const name = decodeURIComponent(/pypi\/([^/]+)\/json/.exec(String(input))![1]!)
            return new Response(
              JSON.stringify(pypiJson(name, [{ version: '1.0.0', uploadTime: '2020-01-01T00:00:00', yanked: false }])),
              { status: 200 },
            )
          }) as typeof fetch
          await Promise.all(names.map((n) => fetchPyPIData(n, slowFetch)))
          expect(peak).toBeLessThanOrEqual(6)
          expect(peak).toBeGreaterThan(0)
        },
      ),
      { numRuns: 100 },
    )
  })
})

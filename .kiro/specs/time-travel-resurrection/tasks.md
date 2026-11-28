# Implementation Tasks

## Task 1: Project Scaffold and Toolchain ✅
*Satisfies: Req 9.1, 9.2*

- Initialise a Vite + React + TypeScript project (`npm create vite@latest`)
- Add Vitest, fast-check, and `jszip` as dev/runtime dependencies
- Configure `vitest` with a jsdom environment and a `src/lib/__tests__/` test root
- Add `eslint` + `prettier` with a minimal shared config
- Confirm `npm run dev`, `npm run build`, and `npm run test` all pass on an empty project

---

## Task 2: GitHub Client (`githubClient.ts`) ✅
*Satisfies: Req 1.1–1.9, 8.1–8.4*

- Implement URL validation (`ValidationError` on mismatch)
- Implement `fetchRepoMeta`: `GET /repos/{owner}/{repo}` → default branch
- Implement `fetchCommit`: `GET /repos/{owner}/{repo}/commits/{ref}` → `RepoMeta` with `timeOfDeath`
- Support `overrideDate` to replace the API-sourced commit date
- Attach `Authorization: Bearer` header when a token is present; read/write token only via `sessionStorage`
- Extract `X-RateLimit-Remaining` from response headers and return it alongside results
- Throw `GithubNotFoundError` on 404, `GithubRateLimitError` on 403/429
- Accept `fetch` as an optional last parameter; cover all branches with mock-fetch unit tests

---

## Task 3: Relic Collector and Dependency-File Parsers ✅
*Satisfies: Req 2.1–2.10, 3.1–3.6, 8.2–8.3*

- Implement `relicCollector.ts`: single `GET /git/trees/{sha}?recursive=1` call; walk for dependency files at root and one level deep; throw `TreeTruncatedError` and continue when `truncated: true`
- Implement parsers (one file each, all accepting raw text strings):
  - `parsers/requirements.ts` — PEP 508; strip `#` comments and `-e` lines
  - `parsers/setupPy.ts` — regex/AST-lite `install_requires`; no `eval`
  - `parsers/setupCfg.ts` — INI `[options]` → `install_requires`
  - `parsers/pyproject.ts` — PEP 621 `[project].dependencies` + Poetry `[tool.poetry.dependencies]`; exclude `python` key
  - `parsers/pipfile.ts` — TOML `[packages]`; `"*"` → null specifier
  - `parsers/environmentYml.ts` — YAML `pip:` block only; skip conda lines
- Merge and deduplicate results (case-insensitive name, prefer most-specific specifier)
- Implement `importScan.ts`: top-level `import`/`from` extraction, root-module only, ≤50 files, ≤2 directory levels; skip stdlib using per-version sets from `importMap.ts`
- Implement `importMap.ts`: static lookup with the minimum entries specified in Req 3.5; unmapped names pass through unchanged
- Write unit tests for each parser (empty file, comment-only, edge cases noted in design) and for import scanning

---

## Task 4: PyPI Client and Python Version Selector ✅
*Satisfies: Req 4.1–4.3, 5.1–5.3, 4.9a*

- Implement `pypiClient.ts`: `GET https://pypi.org/pypi/{name}/json`; in-memory response cache keyed by normalised package name; concurrency limiter (max 6 in-flight); throw `PypiNotFoundError` on 404, `PypiNetworkError` on other non-200; no automatic retry
- Implement `pythonForDate.ts`: bundle `CPYTHON_RELEASES` table from the design; return candidates newest-first filtered to ≥6 months before `timeOfDeath`; detect Python 2 indicators (print-statement regex, `except X, e:` regex, classifier string, `python_requires < 3`) and return `['2.7']` when any is found
- Write unit tests for `pythonForDate` against known dates and Python 2 fixture strings

---

## Task 5: Time-Travel Resolver (`resolveAtDate.ts`) ✅
*Satisfies: Req 4.4–4.11, 5.1–5.2*

- Implement the resolution loop:
  - Obtain candidate list from `pythonForDate`
  - For each candidate (newest → oldest), attempt to resolve every `ParsedRequirement`:
    - Exact pin (`==X.Y.Z`): confirm exists and is not yanked; preserve if valid, else record failure
    - Range or unconstrained: pick newest non-yanked release with `upload_time <= timeOfDeath`, satisfying `requires_python` for this candidate, with a suitable wheel tag (or pure-sdist accepted)
  - Accept first candidate where all packages resolve
  - If none perfect: take the candidate with fewest failures; record `python-version-conflict` items for each failure
- Produce `ResolutionResult` (`resolved[]`, `unresolved[]`, `pythonVersion`)
- Write concrete unit tests: exact-pin preserved, range to newest, all-yanked, no-release-before-date, no-perfect-candidate fallback

---

## Task 6: Kit Generators and Death Certificate → Working CLI Demo ✅
*Satisfies: Req 6.1–6.6, 7.1–7.9*

- Implement `kit/lockfile.ts`: `renderLockfile(resolved[])` → sorted `name==version` lines; `parseLockfile(text)` → `{name, version}[]`
- Implement `kit/dockerfile.ts`: two-stage Dockerfile (uv binary from `ghcr.io/astral-sh/uv:<pinned>`) for supported Python versions; single-stage `pip install --no-deps -r requirements.in` fallback when below uv's minimum; look up the actual uv minimum during implementation
- Implement `kit/resurrectionMd.ts`: repo URL, `timeOfDeath`, Python version, Docker commands, `uv` one-liner (two variants per design), pip fallback with caveat
- Implement `certificate.ts`: map each `UnresolvedPackage` to a `CertificateItem`; add system-library-dependency warnings for the patterns in Req 7.7; add single-stage fallback warning when applicable; compute `overallConfidence` per Req 7.9
- Wire all stages together in a `runPipeline(input: RepoInput, fetch?)` function in `src/lib/pipeline.ts` that returns `{ kit: ResurrectionKit, certificate: DeathCertificate, meta: RepoMeta }`
- **CLI demo**: add a `scripts/demo.ts` (run with `npx tsx`) that accepts a GitHub URL as a CLI arg, calls `runPipeline`, and prints the Dockerfile + `requirements.lock.txt` + a summary of death-certificate items to stdout — this is the working demo milestone
- Write snapshot unit tests for each kit generator against a fixed `ResolutionResult`; verify fallback adds a warning certificate item

---

## Task 7: Property-Based Tests (fast-check) ✅
*Satisfies: Req 2.10, 4.10, 4.11, 5.1, 6.6*

- **Property 1 — Time-Travel Invariant** (`resolveAtDate.prop.test.ts`): arbitrary PyPI metadata + `timeOfDeath` → every `ResolvedPackage.uploadTime <= timeOfDeath`; ≥100 iterations
- **Property 2 — Exact-Pin Preservation** (`resolveAtDate.prop.test.ts`): arbitrary `ParsedRequirement[]` with exact pins + matching PyPI metadata (non-yanked) → exact versions preserved in output; ≥100 iterations
- **Property 3 — Lock-File Round-Trip** (`lockfile.prop.test.ts`): arbitrary `ResolvedPackage[]` → `renderLockfile` then `parseLockfile` → equivalent set; ≥100 iterations
- **Property 4 — Parser Round-Trip** (`parsers.prop.test.ts`): for each of the six formats, generate random `ParsedRequirement[]`, render with per-format test renderer, parse → equivalent set; ≥100 iterations per format
- **Property 5 — Concurrency Limit** (`pypiClient.prop.test.ts`): batch of N > 6 packages with controllable mock `fetch` → in-flight count never exceeds 6; ≥100 iterations
- Tag each test block: `Feature: time-travel-resurrection, Property {N}: {title}`

---

## Task 8: React UI — Form, Progress, and Error States ✅
*Satisfies: Req 1.4–1.8, 7.8, 9.1, 9.3–9.5, 8.4*

- Implement `RepoForm`: URL input, optional Ref input, optional override-date input, `TokenField` (password, sessionStorage only, never localStorage), Submit button; inline validation error on bad URL
- Implement `PipelineProgress`: five stage indicators using `aria-label`; `RateLimitCounter` updated after each GitHub call
- Implement `ErrorBanner`: dismissible, `role="alert"`, `aria-live="assertive"`; handle `GithubNotFoundError`, `GithubRateLimitError`, parser `ParseError`; `TokenField` prompt shown on rate-limit error
- Wire `runPipeline` calls into a `usePipeline` hook that exposes `{ status, kit, certificate, meta, error }` to the form
- Apply CSS custom properties (colour tokens from the design); verify all text/bg pairs pass WCAG 2.1 AA

---

## Task 9: React UI — Kit Panel and Certificate Panel ✅
*Satisfies: Req 6.1–6.6, 7.1–7.9, 9.3–9.4, 9.6–9.7*

- Implement `KitPanel`: three ARIA tabs (Dockerfile / requirements.lock.txt / RESURRECTION.md); `CopyButton` per tab; `DownloadZipButton` that bundles all three files using `jszip`
- Implement `CertificatePanel`: `ConfidenceBadge`; `BlockerWarningBanner` shown when any `blocker` item exists (Req 7.8); `CertificateItem[]` list with `SeverityBadge`, package name, reason, detail
- Confirm keyboard navigation: tab order follows DOM order, all interactive controls have visible focus rings (2 px solid `--color-accent`, 2 px offset), ARIA tab pattern on `KitPanel`
- Confirm `DownloadZipButton` produces a valid ZIP containing `Dockerfile`, `requirements.in`, `requirements.lock.txt`, `RESURRECTION.md`

---

## Task 10: MCP Server (`/mcp`) ✅
*Satisfies: Req 9.1 (server-side reuse of lib)*

- Scaffold an MCP server in `/mcp` (Node, `@modelcontextprotocol/sdk`)
- Expose one tool: `resurrect_repo(url, ref?, overrideDate?, token?)` that calls `runPipeline` from `src/lib/pipeline.ts` and returns the full `ResurrectionKit` + `DeathCertificate` as structured JSON
- Confirm that `src/lib` modules work in Node without modification (the injectable `fetch` parameter is passed as `globalThis.fetch` from Node 18+)
- Add a `README` section documenting how to run and register the MCP server

---

## Task 11: Integration Smoke Tests and `/examples` ✅
*Satisfies: Req 2.1–2.3, 3.1, 4.1–4.5 (offline)*

- Create `/examples/with-requirements/` and `/examples/import-scan-only/`: minimal fixture repositories with enough tree/file data to exercise the full pipeline offline
- Write two Vitest integration tests that call `runPipeline` with the fixture data (mocked `fetch` returning fixture responses) and assert that the Dockerfile, lockfile, and certificate are non-empty and internally consistent
- Verify that identical inputs produce identical outputs across runs (stability check)

---

## Task 12: Deployment and Documentation ✅
*Satisfies: Req 9.1–9.2*

- Add a `vercel.json` (output directory, no server-side functions) and confirm `vite build` produces a deployable `dist/`
- Write a root `README.md`: what Lazarus does, how to run locally, how to use the MCP server, the two `/examples` scenarios, and a brief note on rate limits
- Add a `CONTRIBUTING.md` covering the test strategy (Vitest unit + fast-check property + offline integration)

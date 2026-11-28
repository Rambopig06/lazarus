# Design Document

## Overview

Lazarus is a fully client-side Vite + React + TypeScript application. It accepts a GitHub repository URL, determines the repository's last commit date ("time of death"), resolves every Python dependency to the newest PyPI release that existed on or before that date, and delivers a "resurrection kit" (Dockerfile, lock file, RESURRECTION.md) together with a death certificate.

All pipeline logic lives in `src/lib` as pure, framework-free TypeScript modules with an injectable `fetch` parameter. The React layer in `src/components` owns only UI state and rendering. The same `src/lib` modules are reused by the MCP server in `/mcp` without modification.

---

## Architecture

### Pipeline Data Flow

```mermaid
flowchart TD
    A([User: GitHub URL + optional ref/date/token]) --> B

    subgraph Stage1["Stage 1 — Repository Input & Time of Death"]
        B[githubClient: validate URL] --> C[githubClient: GET /repos/.../commits/ref]
        C --> D{Override date?}
        D -- Yes --> E[Use override date as timeOfDeath]
        D -- No --> F[Extract commit.committer.date]
        E & F --> G[RepoMeta]
    end

    G --> H

    subgraph Stage2["Stage 2 — Relic Collection"]
        H[relicCollector: GET /git/trees/sha?recursive=1] --> I{Dep files found?}
        I -- Yes --> J[Fetch & parse each file\nrequirements/setupPy/setupCfg\npyproject/Pipfile/environmentYml]
        I -- No --> K[importScan: fetch ≤50 .py files\nextract imports → importMap lookup]
        J & K --> L[ParsedRequirement[]]
    end

    L --> M

    subgraph Stage3["Stage 3 — Time-Travel Resolution (loop)"]
        M[pythonForDate: build candidate list\n(newest→oldest, ≥6mo before ToD)] --> N
        N[resolveAtDate loop:\nfor each candidate Python version] --> O
        O[For each package: pick newest\nnon-yanked release ≤ timeOfDeath\nthat satisfies requires_python\n+ wheel availability for this version] --> P
        P{All packages resolved?}
        P -- Yes --> Q[Accept this Python version]
        P -- No --> R{More candidates?}
        R -- Yes --> N
        R -- No --> S[Use candidate with fewest failures\nRecord python-version-conflict items]
        Q & S --> T[ResolutionResult]
    end

    P --> Q & R

    subgraph Stage4["Stage 4 — Resurrection Kit"]
        Q[kit/dockerfile.ts] --> S[Dockerfile string]
        Q2[kit/lockfile.ts] --> T[requirements.lock.txt]
        Q3[kit/resurrectionMd.ts] --> U[RESURRECTION.md]
        S & T & U --> V[ResurrectionKit]
    end

    subgraph Stage5["Stage 5 — Death Certificate"]
        R[certificate.ts: collect\nunresolved + risk items] --> W[DeathCertificate]
    end

    V & W --> X([UI: KitPanel + CertificatePanel])
```

---

## Components and Interfaces

### Module Map

| Module | Responsibility |
|---|---|
| `githubClient.ts` | GitHub REST API: URL validation, commit fetch, tree fetch, rate-limit header tracking, optional Bearer token from `sessionStorage` |
| `relicCollector.ts` | Fetches tree, identifies dependency files, fetches & parses each, activates import scanner fallback, merges/deduplicates results |
| `parsers/requirements.ts` | PEP 508 parser: package name + specifier, strips comments and `-e` lines |
| `parsers/setupPy.ts` | Regex/AST-lite extraction of `install_requires` list — no `eval` |
| `parsers/setupCfg.ts` | INI parser for `[options]` → `install_requires` |
| `parsers/pyproject.ts` | TOML parser for `[project].dependencies` (PEP 621) and `[tool.poetry.dependencies]` |
| `parsers/pipfile.ts` | TOML parser for `[packages]` section; `"*"` → unconstrained |
| `parsers/environmentYml.ts` | YAML parser for `pip:` block entries; ignores conda lines |
| `importScan.ts` | Extracts root-level import names from `.py` source text; filters stdlib |
| `importMap.ts` | Static lookup: import name → PyPI package name |
| `pypiClient.ts` | `GET pypi.org/pypi/{name}/json`; in-memory response cache; concurrency limiter (max 6) |
| `resolveAtDate.ts` | Hosts the resolution loop: for each candidate Python version (from `pythonForDate.ts`), tries to resolve all packages; accepts the first version where all packages resolve, or falls back to the candidate with fewest failures |
| `pythonForDate.ts` | Returns the ordered list of CPython minor version candidates (newest first, filtered to ≥6 months before `timeOfDeath`); detects Python 2 indicators and returns `['2.7']` when found |
| `kit/dockerfile.ts` | Renders a two-stage Dockerfile (compile stage with uv binary copied from the official uv image + runtime stage with `pip install --no-deps`); falls back to a single-stage plain-pip Dockerfile when the selected Python version is older than the minimum uv can target |
| `kit/lockfile.ts` | Renders and parses `requirements.lock.txt` (compiled transitive lock); `requirements.in` is the direct-dependency input file |
| `kit/resurrectionMd.ts` | Renders `RESURRECTION.md` |
| `certificate.ts` | Assembles `DeathCertificate` from `ResolutionResult` |

All `src/lib` modules accept `fetch` as an optional last parameter (defaulting to `globalThis.fetch`) so they work in both browser and Node/MCP contexts without modification.

### TypeScript Interfaces

```typescript
// --- Inputs ---

interface RepoInput {
  url: string;           // https://github.com/{owner}/{repo}[/{ref}]
  ref?: string;          // branch, tag, or commit SHA (parsed from URL or explicit)
  overrideDate?: string; // ISO 8601 date string; if set, used as timeOfDeath
  token?: string;        // GitHub personal access token (read from sessionStorage)
}

// --- Stage 1 output ---

interface RepoMeta {
  owner: string;
  repo: string;
  defaultBranch: string;
  headSha: string;
  timeOfDeath: string;   // ISO 8601 UTC date string
}

// --- Stage 2 output ---

interface ParsedRequirement {
  name: string;          // canonical package name, case-preserved from source
  specifier: string | null; // e.g. ">=1.0,<2.0", "==1.2.3", null = unconstrained
  source: string;        // filename the requirement was parsed from
}

// --- Stage 3 output ---

interface ResolvedPackage {
  name: string;
  version: string;
  uploadTime: string;    // ISO 8601
  source: string;        // source file or "import-scan"
  yanked: boolean;       // always false for chosen package; true only if exact pin was yanked
  requiresPython?: string; // e.g. ">=3.8"
}

type UnresolvedReason =
  | 'not-on-pypi'
  | 'did-not-exist-yet'
  | 'only-yanked'
  | 'pinned-version-yanked'
  | 'python-version-conflict'
  | 'pypi-error'
  | 'system-library-dependency';

interface UnresolvedPackage {
  name: string;
  reason: UnresolvedReason;
  detail: string;
}

interface ResolutionResult {
  resolved: ResolvedPackage[];
  unresolved: UnresolvedPackage[];
  pythonVersion: string;  // e.g. "3.9"
}

// --- Stage 5 output ---

type Severity = 'blocker' | 'warning';
type Confidence = 'high' | 'medium' | 'low';

interface CertificateItem {
  package?: string;
  reason: UnresolvedReason;
  severity: Severity;
  detail: string;
}

interface DeathCertificate {
  items: CertificateItem[];
  overallConfidence: Confidence;
}

// --- Stage 4 output ---

interface ResurrectionKit {
  dockerfile: string;
  requirementsIn: string;  // requirements.in — direct dependency pins (input to uv pip compile)
  lockfile: string;        // requirements.lock.txt — compiled transitive lock output
  resurrectionMd: string;
  uvOneLiner: string;
  // Two-stage (normal): "uv pip install --system --exclude-newer {date} -r requirements.lock.txt"
  // Fallback (old Python, single-stage): "uv pip install --system --exclude-newer {date} -r requirements.in"
  // Note: fallback does not cover transitive dependencies — this is recorded as a warning-severity
  //       death-certificate item when the fallback Dockerfile is used.
  dockerfileStrategy: 'two-stage' | 'single-stage-fallback';
}
```

---

## Data Models

### CPython Release Dates (bundled in `pythonForDate.ts`)

The Python selector needs the `x.y.0` release date for each CPython minor version to determine which version was "current" (latest stable, at least 6 months old) at the time of death.

```typescript
const CPYTHON_RELEASES: Record<string, string> = {
  '2.7':  '2010-07-03',
  '3.0':  '2008-12-03',
  '3.1':  '2009-06-27',
  '3.2':  '2011-02-20',
  '3.3':  '2012-09-29',
  '3.4':  '2014-03-16',
  '3.5':  '2015-09-13',
  '3.6':  '2016-12-23',
  '3.7':  '2018-06-27',
  '3.8':  '2019-10-14',
  '3.9':  '2020-10-05',
  '3.10': '2021-10-04',
  '3.11': '2022-10-24',
  '3.12': '2023-10-02',
  '3.13': '2024-10-07',
};
```

The selector walks this table from newest to oldest, skipping versions whose release date is less than 6 months before `timeOfDeath`, then checks `requires_python` and wheel availability.

### Resolution Loop Algorithm (`resolveAtDate.ts`)

Python version selection and package resolution are **co-dependent** — a package may resolve successfully under Python 3.9 but not 3.10 (wheel availability or `requires_python`). The loop in `resolveAtDate.ts` handles this jointly:

1. **Build candidate list**: Call `pythonForDate.ts`, which returns CPython minor versions in descending order (newest first), filtered to those whose `x.y.0` release date is at least 6 months before `timeOfDeath`. If Python 2 indicators are detected, the list is `['2.7']`.

2. **For each candidate** (newest → oldest):
   - For every package in `ParsedRequirement[]`, query PyPI (via `pypiClient`) and pick the newest non-yanked release that satisfies all three constraints simultaneously:
     - `upload_time <= timeOfDeath`
     - `requires_python` (if present) allows this candidate version
     - wheel availability: a wheel tagged `cpXY`, `py3`, `py2.py3`, or any `none`-ABI wheel exists for this release; pure-sdist-only packages are accepted without a wheel check.
   - Count how many packages resolved successfully.

3. **Accept the first candidate** where all packages resolve. Record it as `pythonVersion` in `ResolutionResult`.

4. **If no candidate resolves everything**: take the candidate with the **fewest unresolved packages**. Record a `python-version-conflict` death-certificate item for each package that failed. Remove the arbitrary fallback to Python 3.9.

### Dockerfile Generation (`kit/dockerfile.ts`)

The generator uses a **two-stage** strategy by default and a **single-stage fallback** for Python versions older than the minimum uv can target.

#### Two-stage Dockerfile (normal path)

```dockerfile
# Stage 1 — compile: resolve full transitive lock with date cut-off
FROM python:3.11-slim AS compile
COPY --from=ghcr.io/astral-sh/uv:<pinned_uv_version> /uv /usr/local/bin/uv
WORKDIR /app
COPY requirements.in .
RUN uv pip compile requirements.in \
      --exclude-newer TIME_OF_DEATH_ISO \
      --python-version X.Y \
      -o requirements.lock.txt

# Stage 2 — runtime: install from the compiled lock
FROM python:X.Y-slim
WORKDIR /app
COPY --from=compile /app/requirements.lock.txt .
RUN pip install --no-deps -r requirements.lock.txt
```

- The uv binary is copied directly from `ghcr.io/astral-sh/uv:<pinned_uv_version>` — no `pip install uv` needed, so this works regardless of the target Python version in stage 2.
- `uv pip compile` in stage 1 computes the full transitive dependency graph with the `--exclude-newer` date cut-off, so every transitive dependency is also time-locked.
- `pip install --no-deps` in stage 2 is safe because the lock is already complete; pip does not need to resolve anything further.
- The compile stage uses a modern Python image (e.g. `python:3.11-slim`) regardless of the target version; only the runtime stage uses `python:X.Y-slim`.

#### Single-stage fallback (old Python versions)

When the selected Python version is below the minimum version that uv supports (verify exact minimum during implementation — do NOT hardcode an assumption), the two-stage approach is not viable because uv may not be able to target that Python version. The fallback generates a single-stage Dockerfile:

```dockerfile
FROM python:X.Y-slim
WORKDIR /app
COPY requirements.in .
RUN pip install --no-index --no-deps -r requirements.in
```

**Naming clarification:**
- `requirements.in` — the direct-dependency file authored by the user (or generated from parsing). Contains only the direct pins from the repository's dependency files.
- `requirements.lock.txt` — the compiled transitive lock output produced by `uv pip compile` in stage 1.

When the fallback is used, `kit/certificate.ts` adds a `warning`-severity death-certificate item explaining that transitive dependencies are not date-locked in this Dockerfile.



`pythonForDate.ts` scans for any of:
- `print` statement without parentheses (regex: `^\s*print\s+[^(]`)
- `except X, e:` syntax (regex: `except\s+\w+\s*,\s*\w+\s*:`)
- Python 2 classifier in metadata files: `Programming Language :: Python :: 2`
- `python_requires` that excludes Python 3 (e.g. `<3`, `==2.*`)

### Stdlib Module Sets (per-version, in `importScan.ts`)

Instead of one superset, `importScan.ts` defines separate stdlib sets per CPython minor version. The import scanner receives the resolved Python version and looks up the correct set before filtering. This matters because some modules that are stdlib in newer Pythons are third-party packages on older Pythons — filtering them out as "stdlib" on the wrong version would silently drop real dependencies.

**Version-sensitive modules:**

| Module | Stdlib from | PyPI package for older versions |
|---|---|---|
| `typing` | 3.5+ (2.7: third-party) | `typing` on PyPI for 2.7 |
| `enum` | 3.4+ (2.7: third-party) | `enum34` on PyPI for 2.7 |
| `secrets` | 3.6+ | — |
| `dataclasses` | 3.7+ | `dataclasses` on PyPI for 3.6 |
| `contextvars` | 3.7+ | — |
| `zoneinfo` | 3.9+ | `backports.zoneinfo` on PyPI for < 3.9 |
| `graphlib` | 3.9+ | — |
| `tomllib` | 3.11+ | `tomli` on PyPI for < 3.11 |

**Base set (Python 3.6):**

`abc`, `ast`, `asyncio`, `atexit`, `base64`, `binascii`, `builtins`, `calendar`, `cgi`, `cgitb`, `chunk`, `cmath`, `cmd`, `code`, `codecs`, `codeop`, `colorsys`, `compileall`, `concurrent`, `configparser`, `contextlib`, `copy`, `copyreg`, `cProfile`, `csv`, `ctypes`, `curses`, `datetime`, `dbm`, `decimal`, `difflib`, `dis`, `doctest`, `email`, `encodings`, `enum`, `errno`, `faulthandler`, `fcntl`, `filecmp`, `fileinput`, `fnmatch`, `fractions`, `ftplib`, `functools`, `gc`, `getopt`, `getpass`, `gettext`, `glob`, `grp`, `gzip`, `hashlib`, `heapq`, `hmac`, `html`, `http`, `idlelib`, `imaplib`, `importlib`, `inspect`, `io`, `ipaddress`, `itertools`, `json`, `keyword`, `lib2to3`, `linecache`, `locale`, `logging`, `lzma`, `mailbox`, `mailcap`, `marshal`, `math`, `mimetypes`, `mmap`, `modulefinder`, `multiprocessing`, `netrc`, `nis`, `nntplib`, `numbers`, `operator`, `optparse`, `os`, `ossaudiodev`, `pathlib`, `pdb`, `pickle`, `pickletools`, `pipes`, `pkgutil`, `platform`, `plistlib`, `poplib`, `posix`, `posixpath`, `pprint`, `profile`, `pstats`, `pty`, `pwd`, `py_compile`, `pyclbr`, `pydoc`, `queue`, `quopri`, `random`, `re`, `readline`, `reprlib`, `resource`, `rlcompleter`, `runpy`, `sched`, `secrets`, `select`, `selectors`, `shelve`, `shlex`, `shutil`, `signal`, `site`, `smtpd`, `smtplib`, `sndhdr`, `socket`, `socketserver`, `spwd`, `sqlite3`, `sre_compile`, `sre_constants`, `sre_parse`, `ssl`, `stat`, `statistics`, `string`, `stringprep`, `struct`, `subprocess`, `sunau`, `symtable`, `sys`, `sysconfig`, `syslog`, `tabnanny`, `tarfile`, `telnetlib`, `tempfile`, `termios`, `test`, `textwrap`, `threading`, `time`, `timeit`, `tkinter`, `token`, `tokenize`, `trace`, `traceback`, `tracemalloc`, `tty`, `turtle`, `turtledemo`, `types`, `typing`, `unicodedata`, `unittest`, `urllib`, `uu`, `uuid`, `venv`, `warnings`, `wave`, `weakref`, `webbrowser`, `wsgiref`, `xdrlib`, `xml`, `xmlrpc`, `zipapp`, `zipfile`, `zipimport`, `zlib`, `_thread`

**Per-version deltas (additions over base):**

| Version | Additions |
|---|---|
| 3.7 | `dataclasses`, `contextvars` |
| 3.9 | `zoneinfo`, `graphlib` |
| 3.11 | `tomllib` |
| 3.12 | (no new stdlib additions tracked here) |
| 3.13 | (no new stdlib additions tracked here) |

**Python 2.7 set:**

Python 2.7 uses a separate set built from the Python 2.7 documentation. Key differences from the 3.6 base:
- **Excludes** (stdlib in 3.x, not 2.7): `asyncio`, `configparser` (use `ConfigParser`), `enum`, `ipaddress`, `pathlib`, `secrets`, `typing`, `contextvars`, `dataclasses`, `zoneinfo`, `graphlib`, `tomllib`, `faulthandler`, `importlib` (partial), `venv`
- **Includes** (Python 2.7 stdlib only, removed in 3.x): `anydbm`, `BaseHTTPServer`, `CGIHTTPServer`, `cPickle`, `cStringIO`, `commands`, `compiler`, `dircache`, `dl`, `dumbdbm`, `dummy_thread`, `exceptions`, `future_builtins`, `htmlentitydefs`, `htmllib`, `HTMLParser`, `httplib`, `ihooks`, `imputil`, `markupbase`, `md5`, `mhlib`, `mimetools`, `multifile`, `mutex`, `new`, `popen2`, `posixfile`, `Queue`, `repr`, `rexec`, `robotparser`, `sets`, `sha`, `SimpleHTTPServer`, `SimpleXMLRPCServer`, `sgmllib`, `SocketServer`, `statvfs`, `StringIO`, `symbol`, `thread`, `Tkinter`, `toaiff`, `urllib2`, `urlparse`, `UserDict`, `UserList`, `UserString`, `whichdb`

**Corrections from previous superset:**
- `unittest2` removed — it is a third-party package, not stdlib.
- `exception` corrected to `exceptions` (the Python 2.7 built-in module).
- Duplicates removed.

The filter checks membership in the set for the resolved Python version. False negatives (retaining a stdlib module as a candidate) are harmless; false positives (discarding a real third-party package) are avoided by keeping the per-version sets accurate.

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The feature uses [fast-check](https://github.com/dubzzz/fast-check) for property-based testing. Each property test runs a minimum of 100 iterations.

### Property 1: Time-Travel Invariant

*For any* arbitrary set of PyPI package metadata (varying names, release versions, upload times) and any `timeOfDeath` date, every version chosen by `resolveAtDate` has `uploadTime <= timeOfDeath`.

**Validates: Requirements 4.4, 4.5, 4.10**

### Property 2: Exact-Pin Preservation

*For any* `ParsedRequirement[]` input that includes exact version pins (`==X.Y.Z`), when the pinned version exists in the generated PyPI metadata and is not yanked, those exact versions appear unchanged in the `ResolvedPackage[]` output.

**Validates: Requirements 4.6, 4.11**

### Property 3: Lock-File Round-Trip

*For any* non-empty `ResolvedPackage[]`, calling `renderLockfile()` then parsing the result with `parseLockfile()` produces a package–version set equivalent to the input (same names and versions, order-independent).

**Validates: Requirements 6.3, 6.6**

### Property 4: Parser Round-Trip (generator-based)

*For any* randomly generated `ParsedRequirement[]` set (random package names and version specifiers), for each of the six dependency file formats (requirements.txt, setup.py `install_requires`, setup.cfg `[options]`, pyproject.toml `[project].dependencies`, Pipfile `[packages]`, environment.yml `pip:` block): serialising the requirement set into that format using a test renderer, then parsing the result with the corresponding parser, SHALL produce a package set equivalent to the original (same names and specifiers, order-independent). The generator produces random `ParsedRequirement[]` values directly — it does not generate arbitrary raw file text.

**Validates: Requirements 2.3, 2.10**

### Property 5: Concurrency Limit

*For any* batch of N packages (N > 6) submitted to `pypiClient`, regardless of the order in which mocked `fetch` responses resolve, the number of in-flight requests never exceeds 6 at any point in time.

**Validates: Requirements 4.3, 5.1**

---

## Error Handling

| Scenario | Module | Error type | User-facing message | Recovery action |
|---|---|---|---|---|
| GitHub 404 (repo not found / private) | `githubClient` | `GithubNotFoundError` | "Repository not found or is private. Check the URL or make it public." | Show `ErrorBanner`; allow URL correction |
| GitHub 403 / 429 (rate limited) | `githubClient` | `GithubRateLimitError` | "GitHub rate limit reached. Resets at {resetTime}. Supply a personal access token to continue." | Show `TokenField` prompt; retry after token entry |
| GitHub tree response has `truncated: true` | `relicCollector` | `TreeTruncatedError` | "Repository tree is too large to fetch completely. Some dependency files may be missed." | Continue with partial tree; add warning to death certificate |
| PyPI 404 (package not on PyPI) | `pypiClient` | `PypiNotFoundError` | (silent — recorded in death certificate) | `certificate.ts` adds `not-on-pypi` / `blocker` item |
| PyPI non-200 (network / server error) | `pypiClient` | `PypiNetworkError` | (silent — recorded in death certificate) | `certificate.ts` adds `pypi-error` / `blocker` item; no retry |
| Package has no releases before Time_of_Death | `resolveAtDate` | `NoReleaseAtDateError` | (silent — recorded in death certificate) | `certificate.ts` adds `did-not-exist-yet` / `blocker` item |
| All releases before Time_of_Death are yanked | `resolveAtDate` | `AllYankedError` | (silent — recorded in death certificate) | `certificate.ts` adds `only-yanked` / `blocker` item |
| Exact pin is yanked | `resolveAtDate` | `PinnedVersionYankedError` | (silent — recorded in death certificate) | `certificate.ts` adds `pinned-version-yanked` / `warning` item |
| Python version conflict (no minor version fits all packages) | `resolveAtDate` | `PythonVersionConflictError` | (silent — recorded in death certificate) | `certificate.ts` adds `python-version-conflict` / `blocker` item; the resolution loop selects the candidate with the fewest failures (see Stage 3 algorithm) so a Dockerfile is still produced |
| TOML parse error in `pyproject.toml` or `Pipfile` | `parsers/pyproject`, `parsers/pipfile` | `ParseError` | "Failed to parse {filename}: {detail}. File will be skipped." | Skip that file; continue with other dependency files; add `ErrorBanner` |
| YAML parse error in `environment.yml` | `parsers/environmentYml` | `ParseError` | "Failed to parse environment.yml: {detail}. File will be skipped." | Skip that file; add `ErrorBanner` |
| Invalid GitHub URL format | `githubClient` | `ValidationError` | "URL must be https://github.com/{owner}/{repo} with an optional branch, tag, or commit SHA." | Show inline field error; no network request made |

All errors thrown from `src/lib` are plain typed objects (not `Error` subclasses) so they serialize cleanly across the MCP boundary. React components catch them in a top-level error boundary and route to `ErrorBanner`.

---

## Testing Strategy

### Unit Tests (Vitest)

Each `src/lib` module has a corresponding test file in `src/lib/__tests__/`. Focus areas:

- **Parsers**: concrete examples for each file format, including edge cases (empty file, comment-only file, mixed conda+pip in `environment.yml`, Poetry dev dependencies excluded, `python` key excluded from pyproject). Property 4 uses a test renderer per format rather than generating arbitrary file text — each format has a companion `render{Format}()` helper used only in tests.
- **resolveAtDate**: concrete scenarios — exact pin preserved, range resolved to newest eligible, all-yanked fallback, no-release-before-date fallback, loop selects candidate with fewest failures when no perfect match exists.
- **pythonForDate**: known dates → expected candidate lists (not a single version); Python 2 indicator detection from fixture source strings returns `['2.7']` as the sole candidate.
- **certificate**: each `UnresolvedReason` maps to the correct `Severity` and `overallConfidence` rule.
- **kit generators**: snapshot tests for two-stage Dockerfile, single-stage fallback Dockerfile, `requirements.in`, `requirements.lock.txt`, and RESURRECTION.md against a fixed `ResolutionResult`; verify fallback adds a warning death-certificate item.
- **githubClient**: mock-fetch tests for URL construction, Bearer header injection, `X-RateLimit-Remaining` extraction.

### Property-Based Tests (fast-check, Vitest)

Each property runs ≥ 100 iterations. Tag format in test comments: `Feature: time-travel-resurrection, Property {N}: {title}`.

| Property | File | Tag |
|---|---|---|
| 1 — Time-Travel Invariant | `src/lib/__tests__/resolveAtDate.prop.test.ts` | `Property 1: Time-Travel Invariant` |
| 2 — Exact-Pin Preservation | `src/lib/__tests__/resolveAtDate.prop.test.ts` | `Property 2: Exact-Pin Preservation` |
| 3 — Lock-File Round-Trip | `src/lib/__tests__/lockfile.prop.test.ts` | `Property 3: Lock-File Round-Trip` |
| 4 — Parser Round-Trip | `src/lib/__tests__/parsers.prop.test.ts` | `Property 4: Parser Round-Trip` |
| 5 — Concurrency Limit | `src/lib/__tests__/pypiClient.prop.test.ts` | `Property 5: Concurrency Limit` |

### Integration / End-to-End

Manual smoke test against two pinned real repositories in `/examples`: one with a `requirements.txt` and one that relies on import scanning. Both are verified to produce a stable resurrection kit across runs.

No automated network tests — the CI suite runs entirely offline using mocked `fetch`.

---

## UI Component Tree

```
App
├── RepoForm
│   ├── URL input (text)
│   ├── Ref input (text, optional)
│   ├── Override date input (date, optional)
│   ├── TokenField (password input, sessionStorage only)
│   └── Submit button
├── PipelineProgress          (visible during pipeline run)
│   ├── Stage indicators ×5
│   └── RateLimitCounter
├── ErrorBanner               (dismissible, role="alert")
├── KitPanel                  (visible when kit is ready)
│   ├── Tab: Dockerfile
│   ├── Tab: requirements.lock.txt
│   ├── Tab: RESURRECTION.md
│   ├── CopyButton (per tab)
│   └── DownloadZipButton
└── CertificatePanel          (visible when kit is ready)
    ├── ConfidenceBadge
    ├── BlockerWarningBanner   (visible only when any blocker exists)
    └── CertificateItem[]
        ├── SeverityBadge
        ├── Package name
        ├── Reason code
        └── Detail text
```

### Theme and Accessibility

The graveyard/Halloween theme is applied through colour tokens only — text and background combinations must all meet WCAG 2.1 AA (4.5:1 for normal text, 3:1 for large text).

| Token | Hex | Usage |
|---|---|---|
| `--color-bg` | `#0d0d0d` | Page background |
| `--color-surface` | `#1a1a1a` | Card/panel background |
| `--color-border` | `#3a3a3a` | Borders |
| `--color-text-primary` | `#e8e4d9` | Primary text (passes AA on `--color-surface`) |
| `--color-text-muted` | `#9a9a8e` | Muted labels |
| `--color-accent` | `#7caa5a` | Moss green — links, focus rings, progress |
| `--color-blocker` | `#c0392b` | Blocker severity badge background |
| `--color-warning` | `#d4860a` | Warning severity badge background |
| `--color-high` | `#2e7d32` | High confidence badge |
| `--color-medium` | `#d4860a` | Medium confidence badge |
| `--color-low` | `#c0392b` | Low confidence badge |

All interactive elements have a visible focus ring (2 px solid `--color-accent`, 2 px offset). Tab order follows DOM order. `ErrorBanner` uses `role="alert"` and `aria-live="assertive"`. `PipelineProgress` uses `aria-label` on each stage indicator. `KitPanel` tabs follow the ARIA tab pattern (`role="tablist"`, `role="tab"`, `role="tabpanel"`). `TokenField` uses `type="password"` with an explicit `<label>` and a visible reminder that the token is never persisted beyond the session.

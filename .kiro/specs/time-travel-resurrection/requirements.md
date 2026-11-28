# Requirements Document

## Introduction

Lazarus is a browser-based tool that resurrects dead Python code from public GitHub repositories. A user provides a GitHub repo URL (and optionally a branch/commit ref and an override date). Lazarus fetches the repository's last commit date ("time of death"), collects its Python dependency declarations, resolves every dependency to the newest PyPI release that existed on or before that date, and produces a "resurrection kit" (pinned Dockerfile, lock file, run instructions) together with a "death certificate" that lists risks and unresolvable issues.

The entire pipeline runs in the browser against the public GitHub REST API and PyPI JSON API. No server, no accounts, and no stored API keys are required.

## Glossary

- **App**: The Lazarus browser application (Vite + React + TypeScript).
- **GitHub_Client**: The module in `src/lib` responsible for GitHub REST API calls, rate-limit handling, and optional token injection.
- **Relic_Collector**: The module that fetches the repository's git tree and reads dependency declaration files.
- **Parser**: Any of the individual dependency-file parsers (`requirements.txt`, `setup.py`, `setup.cfg`, `pyproject.toml`, `Pipfile`, `environment.yml`).
- **Import_Scanner**: The module (`importScan.ts`) that reads `.py` source files and extracts top-level import names.
- **Import_Map**: The lookup table (`importMap.ts`) that maps import names to PyPI package names (e.g. `sklearn` → `scikit-learn`, `cv2` → `opencv-python`, `PIL` → `Pillow`, `yaml` → `PyYAML`).
- **Resolver**: The time-travel dependency resolver (`resolveAtDate.ts`) that queries PyPI and picks the newest non-yanked release on or before the time of death.
- **Python_Selector**: The module (`pythonForDate.ts`) that returns the CPython minor version that was current (latest stable) at a given date.
- **Kit_Generator**: The collection of modules in `src/lib/kit/` that render the Dockerfile, lock file, and RESURRECTION.md.
- **Certificate_Generator**: The module that assembles the death certificate from Resolver and Kit_Generator outputs.
- **PyPI_Cache**: An in-memory response cache for PyPI JSON API responses, shared across all Resolver calls within a session.
- **Time_of_Death**: The UTC date of the repository's last commit, or the user-supplied override date.
- **Resurrection_Kit**: The set of generated artefacts: `Dockerfile`, `requirements.lock.txt`, `RESURRECTION.md`, and the `uv` one-liner.
- **Death_Certificate**: The structured report listing packages that could not be resolved and risk items, each with a confidence level.
- **Confidence_Level**: One of `high`, `medium`, or `low`, describing the overall certainty that the generated kit will work. Applies to the kit as a whole, not to individual death-certificate items.
- **Severity**: One of `blocker` or `warning`, describing the impact of an individual death-certificate item. `blocker` means the kit is very likely broken; `warning` means it may work but requires manual verification.

---

## Requirements

### Requirement 1: Repository Input and Time of Death

**User Story:** As a developer, I want to paste a GitHub repository URL and have Lazarus determine the last commit date automatically, so that I can start the resurrection process without looking up metadata manually.

#### Acceptance Criteria

1. THE App SHALL accept a public GitHub repository URL in the format `https://github.com/{owner}/{repo}` with an optional `{ref}` path segment (branch name, tag, or commit SHA).
2. WHEN a valid repository URL is submitted, THE GitHub_Client SHALL fetch the commit date of the tip of the specified ref (or the default branch when no ref is provided) using the GitHub REST API endpoint `GET /repos/{owner}/{repo}/commits/{ref}`.
3. WHEN the GitHub REST API returns a successful response, THE App SHALL set the Time_of_Death to the UTC date extracted from the `commit.committer.date` field.
4. WHERE the user supplies an override date, THE App SHALL use that date as the Time_of_Death instead of the value returned by the GitHub REST API.
5. IF the submitted URL does not match the expected GitHub URL pattern, THEN THE App SHALL display a descriptive validation error before making any network request.
6. IF the GitHub REST API returns a 404 response, THEN THE App SHALL display an error message stating that the repository was not found or is private.
7. IF the GitHub REST API returns a 403 or 429 response indicating rate limiting, THEN THE GitHub_Client SHALL display the rate-limit reset time and prompt the user to supply an optional personal access token.
8. WHERE the user supplies a personal access token, THE GitHub_Client SHALL attach it as a `Authorization: Bearer {token}` header and SHALL store it only in `sessionStorage`, never in `localStorage` or any persistent store.
9. THE GitHub_Client SHALL fetch the repository's git tree with a single call to `GET /repos/{owner}/{repo}/git/trees/{sha}?recursive=1` and SHALL NOT make additional tree-walking requests.

---

### Requirement 2: Relic Collection — Dependency File Parsing

**User Story:** As a developer, I want Lazarus to automatically find and parse any dependency declaration files in the repository, so that I do not need to identify or copy them myself.

#### Acceptance Criteria

1. WHEN the git tree is available, THE Relic_Collector SHALL search for the following files at the repository root and in any first-level subdirectory: `requirements.txt`, `setup.py`, `setup.cfg`, `pyproject.toml`, `Pipfile`, `environment.yml`.
2. WHEN one or more dependency files are found, THE Relic_Collector SHALL fetch and parse each file using the corresponding Parser.
3. THE Parser for `requirements.txt` SHALL extract package names and version specifiers using PEP 508 syntax, ignoring comment lines (prefixed with `#`) and editable installs (prefixed with `-e`).
4. THE Parser for `setup.py` SHALL extract `install_requires` entries using regex and AST-lite analysis, without executing the file.
5. THE Parser for `setup.cfg` SHALL extract `install_requires` entries from the `[options]` section.
6. THE Parser for `pyproject.toml` SHALL extract dependencies from the `[project].dependencies` array (PEP 621) and from the `[tool.poetry.dependencies]` table (Poetry), excluding the `python` key.
7. THE Parser for `Pipfile` SHALL extract packages from the `[packages]` section, mapping `"*"` version specifiers to an unconstrained requirement.
8. THE Parser for `environment.yml` SHALL extract entries from the `dependencies` list that are pip package specifiers (entries under a `- pip:` block), ignoring conda-only package lines.
9. WHEN multiple dependency files are found, THE Relic_Collector SHALL merge their package lists, deduplicating by package name (case-insensitive) and preferring the most specific version specifier.
10. FOR ALL dependency declaration files, the parser round-trip property SHALL hold as follows: for each of the six dependency file formats, generating a random `ParsedRequirement[]` set, rendering it into that format using a test renderer, then parsing the rendered output with the corresponding Parser SHALL produce a package set equivalent to the original (same names and specifiers, order-independent). The test does not generate arbitrary raw file text; it generates `ParsedRequirement[]` values directly and serialises them via a per-format renderer.

---

### Requirement 3: Relic Collection — Import Scanning Fallback

**User Story:** As a developer, I want Lazarus to infer dependencies from Python import statements when no dependency files exist, so that I can resurrect repositories that never had formal dependency declarations.

#### Acceptance Criteria

1. WHEN no dependency declaration file is found in the repository, THE Relic_Collector SHALL activate the Import_Scanner fallback.
2. WHEN the Import_Scanner is active, THE Import_Scanner SHALL fetch and scan all `.py` files at the repository root and up to two directory levels deep, subject to a maximum of 50 files.
3. THE Import_Scanner SHALL extract top-level `import X` and `from X import ...` statements, taking only the root module name (the part before the first `.`).
4. THE Import_Scanner SHALL remove all module names that are part of the Python standard library for the Python version selected by the Python_Selector.
5. THE Import_Map SHALL translate each remaining import name to its canonical PyPI package name using a built-in lookup table that includes at minimum: `sklearn` → `scikit-learn`, `cv2` → `opencv-python`, `PIL` → `Pillow`, `yaml` → `PyYAML`, `bs4` → `beautifulsoup4`, `dotenv` → `python-dotenv`, `gi` → `PyGObject`, `wx` → `wxPython`.
6. WHEN an import name has no entry in the Import_Map, THE Import_Map SHALL return the import name unchanged as the candidate PyPI package name.

---

### Requirement 4: Time-Travel Resolution

**User Story:** As a developer, I want Lazarus to resolve every dependency to the newest version that existed at the repository's time of death, so that I can recreate the original runtime environment as closely as possible.

#### Acceptance Criteria

1. WHEN the package list is ready, THE Resolver SHALL query the PyPI JSON API at `https://pypi.org/pypi/{name}/json` for each package.
2. THE PyPI_Cache SHALL store each PyPI JSON API response in memory and SHALL return the cached response on subsequent requests for the same package name within the same session.
3. THE Resolver SHALL enforce a maximum of 6 concurrent PyPI JSON API requests at any time.
4. WHEN a package's PyPI response is received, THE Resolver SHALL consider only releases whose `upload_time` is on or before the Time_of_Death (UTC comparison).
5. WHEN multiple eligible releases exist, THE Resolver SHALL select the release with the latest `upload_time` that is not flagged as yanked (`yanked: true`).
6. WHEN the original requirement includes an exact version pin (e.g. `==1.2.3`), THE Resolver SHALL look up the pinned version in the PyPI JSON response to confirm it exists and is not yanked; IF the version exists and is not yanked, THEN THE Resolver SHALL preserve that exact version without substituting a newer one; IF the version does not exist or is yanked, THEN THE Resolver SHALL record an appropriate death-certificate entry.
7. WHEN the original requirement includes a version range (e.g. `>=1.0,<2.0`), THE Resolver SHALL select the newest eligible release that satisfies the range.
8. WHEN no eligible non-yanked release exists on or before the Time_of_Death, THE Resolver SHALL record a `not-found-at-date` entry in the Death_Certificate for that package.
9. THE Python version and package resolution SHALL be performed jointly by a loop in the Resolver (calling the Python_Selector for the ordered candidate list): (a) THE Python_Selector SHALL build a list of CPython minor version candidates in descending order (newest first), filtered to those whose `x.y.0` release date is at least 6 months before the Time_of_Death; WHEN the repository contains Python 2 indicators — `print` statements without parentheses, `except X, e:` syntax, a Python 2 classifier in `setup.py`, `setup.cfg`, or `pyproject.toml`, or a `python_requires` value that excludes Python 3 — the only candidate SHALL be `['2.7']`; (b) THE Resolver SHALL iterate over candidates from newest to oldest; for each candidate, it SHALL attempt to resolve every package to the newest non-yanked release on or before the Time_of_Death that satisfies `requires_python` for that candidate AND has a wheel tagged `cpXY`, `py3`, `py2.py3`, or any `none`-ABI wheel (pure-sdist-only packages are accepted without a wheel check); (c) THE Resolver SHALL accept the first candidate where ALL packages resolve; (d) IF no candidate resolves all packages, THE Resolver SHALL select the candidate with the fewest unresolved packages and SHALL record `python-version-conflict` death-certificate items for each package that failed; there is no hardcoded fallback version.
10. FOR ALL packages resolved by the Resolver, every chosen release SHALL have an `upload_time` on or before the Time_of_Death (time-travel invariant property).
11. FOR ALL packages with exact version pins in the input, THE Resolver SHALL preserve those exact versions in the output (exact-pin preservation property).

---

### Requirement 5: PyPI API Politeness and Rate Limiting

**User Story:** As a developer, I want Lazarus to stay within PyPI's acceptable use limits, so that my session is not blocked and other users are not affected.

#### Acceptance Criteria

1. THE Resolver SHALL not issue more than 6 concurrent requests to `pypi.org` at any time.
2. WHILE a PyPI response is cached, THE Resolver SHALL serve subsequent requests for the same package from the PyPI_Cache without making a network call.
3. IF a PyPI JSON API request returns a non-200 response, THEN THE Resolver SHALL record the package as unresolved in the Death_Certificate with a `pypi-error` reason and SHALL NOT retry automatically.

---

### Requirement 6: Resurrection Kit Generation

**User Story:** As a developer, I want Lazarus to produce ready-to-use artefacts, so that I can run the resurrected code with minimal manual steps.

#### Acceptance Criteria

1. WHEN resolution is complete, THE Kit_Generator SHALL produce a two-stage `Dockerfile`. Stage 1 (compile stage) copies the uv binary directly from `ghcr.io/astral-sh/uv:<pinned_uv_version>` using `COPY --from=…`, copies `requirements.in`, and runs `uv pip compile requirements.in --exclude-newer TIME_OF_DEATH_ISO --python-version X.Y -o requirements.lock.txt`. Stage 2 (runtime stage) uses the `python:X.Y-slim` base image (where `X.Y` is the version selected by the resolution loop), copies `requirements.lock.txt` from the compile stage, and runs `pip install --no-deps -r requirements.lock.txt`. WHEN the selected Python version is below the minimum version that uv can target, THE Kit_Generator SHALL instead produce a single-stage Dockerfile using `python:X.Y-slim` with `pip install --no-deps -r requirements.in`, and SHALL add a `warning`-severity death-certificate item noting that transitive dependencies are not date-locked in this configuration.
2. THE `Dockerfile` generated by the Kit_Generator SHALL use `COPY --from=ghcr.io/astral-sh/uv:<pinned_uv_version> /uv /usr/local/bin/uv` in the compile stage (no `pip install uv`), so that the uv binary is available regardless of which Python version is in the base image. The compile stage SHALL run `uv pip compile requirements.in --exclude-newer TIME_OF_DEATH_ISO --python-version X.Y -o requirements.lock.txt` to compute the full transitive dependency lock with the date cut-off applied. The runtime stage SHALL run `pip install --no-deps -r requirements.lock.txt` because the lock is already complete and pip does not need to resolve anything further.
3. THE Kit_Generator SHALL produce a `requirements.in` file containing the direct dependency pins (one `{name}{specifier}` line per package from the parsed requirement files, sorted alphabetically), and a `requirements.lock.txt` file containing the full transitive lock (one `{name}=={version}` line per resolved package, sorted alphabetically). `requirements.in` is the input to `uv pip compile`; `requirements.lock.txt` is its output.
4. THE Kit_Generator SHALL produce a `RESURRECTION.md` containing: the repository URL, the Time_of_Death, the selected Python version, copy-pasteable build and run commands for Docker, the `uv` one-liner as the primary recommended install method, and plain `pip install -r requirements.lock.txt` documented as a fallback with an explicit note that `pip` does NOT apply the date cut-off to transitive dependencies.
5. THE Kit_Generator SHALL include in `RESURRECTION.md` a `uv pip install --system --exclude-newer {TIME_OF_DEATH_ISO} -r requirements.lock.txt` one-liner (when the two-stage Dockerfile is used) or a `uv pip install --system --exclude-newer {TIME_OF_DEATH_ISO} -r requirements.in` one-liner (when the single-stage fallback is used), with a note in the fallback case that transitive dependencies are not date-locked.
6. FOR ALL valid resolved package sets, parsing the generated `requirements.lock.txt` SHALL produce a package list equivalent to the resolved set (lock-file round-trip property).

---

### Requirement 7: Death Certificate

**User Story:** As a developer, I want a clear report of everything Lazarus could not resolve or flagged as risky, so that I know what manual work remains before the code will run.

#### Acceptance Criteria

1. WHEN kit generation is complete, THE Certificate_Generator SHALL produce a Death_Certificate listing every unresolved and risk item.
2. THE Certificate_Generator SHALL include an entry for each package that was not found on PyPI at all, with reason `not-on-pypi` and severity `blocker`.
3. THE Certificate_Generator SHALL include an entry for each package where no release existed on or before the Time_of_Death, with reason `did-not-exist-yet` and severity `blocker`.
4. THE Certificate_Generator SHALL include an entry for each package where only yanked releases were available on or before the Time_of_Death, with reason `only-yanked` and severity `blocker`.
5. THE Certificate_Generator SHALL include an entry for each package where the pinned version was yanked, with reason `pinned-version-yanked` and severity `warning`.
6. THE Certificate_Generator SHALL include an entry when the selected Python version conflicts with a `python_requires` specifier declared in any parsed dependency file, with reason `python-version-conflict` and severity `blocker`.
7. THE Certificate_Generator SHALL include a warning entry for each package whose name matches the patterns `tensorflow-gpu`, `torch` (when any CUDA extra is requested), `opencv-*`, `psycopg2` (non-binary), or `mysqlclient`, with reason `system-library-dependency` and severity `warning`.
8. WHEN the Death_Certificate contains at least one item with severity `blocker`, THE App SHALL display a prominent warning stating that the generated kit may not run without manual intervention, and SHALL NOT present the kit as guaranteed to work.
9. THE Certificate_Generator SHALL assign an overall Confidence_Level to the entire kit: `high` when no death-certificate entries exist, `medium` when only `warning`-severity entries exist, and `low` when any `blocker`-severity entry exists.

---

### Requirement 8: GitHub API Efficiency

**User Story:** As a developer using the unauthenticated GitHub API (60 requests/hour), I want Lazarus to minimise the number of API calls, so that my rate-limit budget is not exhausted on a single repository.

#### Acceptance Criteria

1. THE GitHub_Client SHALL resolve the repository metadata using no more than 3 API calls: `GET /repos/{owner}/{repo}` to obtain the default branch, `GET /repos/{owner}/{repo}/commits/{ref}` to obtain the commit date and tree SHA, and `GET /repos/{owner}/{repo}/git/trees/{sha}?recursive=1` to fetch the full tree. File fetches from `raw.githubusercontent.com` do not count against the GitHub REST API rate limit.
2. THE GitHub_Client SHALL fetch each dependency file's content with exactly one call to the GitHub raw content URL (`raw.githubusercontent.com`) per file, and SHALL NOT re-fetch a file already retrieved in the current session.
3. WHEN the Import_Scanner fallback is active, THE Import_Scanner SHALL fetch each `.py` file with exactly one raw content request and SHALL stop fetching once 50 files have been retrieved.
4. THE App SHALL display the user's remaining GitHub API rate-limit count (obtained from the `X-RateLimit-Remaining` response header) after each GitHub API call.

---

### Requirement 9: Browser Compatibility and UI

**User Story:** As a developer, I want to use Lazarus from any modern browser without installing anything, so that I can quickly revive a repo from wherever I am.

#### Acceptance Criteria

1. THE App SHALL run entirely in the browser using the Vite + React + TypeScript stack and SHALL NOT require a backend server.
2. THE App SHALL be deployable as a static site on Vercel free tier with no server-side functions.
3. THE App SHALL meet WCAG 2.1 Level AA colour contrast requirements for all text and interactive elements.
4. THE App SHALL be fully operable with a keyboard alone, with visible focus indicators on all interactive controls.
5. WHEN the resurrection pipeline is running, THE App SHALL display a progress indicator showing the current stage (fetching commit, collecting relics, resolving packages, generating kit).
6. WHEN the Resurrection_Kit is ready, THE App SHALL allow the user to copy each artefact to the clipboard with a single interaction.
7. WHEN the Resurrection_Kit is ready, THE App SHALL allow the user to download all artefacts as a single ZIP file.

/**
 * Generate a Dockerfile for the resurrection kit.
 *
 * Two strategies:
 * - two-stage: uses uv binary copied from ghcr.io/astral-sh/uv:<pinned_uv_version>
 *   to compile requirements.in into requirements.lock.txt with --exclude-newer.
 *   Both compile and runtime stages use the same Python version.
 * - single-stage-fallback: plain pip install when Python version is below uv's minimum.
 *
 * uv supports Python 3.8+ as a target. For anything older (2.7, 3.0-3.7),
 * we fall back to single-stage.
 */

// Latest stable uv version (pinned for reproducibility)
export const PINNED_UV_VERSION = '0.5.4'

// Minimum Python minor version that uv can target (3.8)
// Reference: https://docs.astral.sh/uv/ — uv supports Python 3.8+
export const UV_MIN_PYTHON_MINOR = 8

export type DockerfileStrategy = 'two-stage' | 'single-stage-fallback'

export function isTwoStageViable(pythonVersion: string): boolean {
  if (pythonVersion.startsWith('2.')) return false
  const parts = pythonVersion.split('.')
  const minor = Number(parts[1] ?? '0')
  return minor >= UV_MIN_PYTHON_MINOR
}

export function renderDockerfile(
  pythonVersion: string,
  timeOfDeath: string,
): { dockerfile: string; strategy: DockerfileStrategy } {
  if (!isTwoStageViable(pythonVersion)) {
    return {
      strategy: 'single-stage-fallback',
      dockerfile: renderSingleStage(pythonVersion),
    }
  }

  return {
    strategy: 'two-stage',
    dockerfile: renderTwoStage(pythonVersion, timeOfDeath),
  }
}

function renderTwoStage(pythonVersion: string, timeOfDeath: string): string {
  // Normalize TOD to date-only for --exclude-newer
  const todDate = timeOfDeath.split('T')[0]!

  return `# Stage 1 — compile: resolve full transitive lock with date cut-off
FROM python:${pythonVersion}-slim AS compile
COPY --from=ghcr.io/astral-sh/uv:${PINNED_UV_VERSION} /uv /usr/local/bin/uv
WORKDIR /app
COPY requirements.in .
RUN uv pip compile requirements.in \\
      --exclude-newer ${todDate} \\
      --python-version ${pythonVersion} \\
      -o requirements.lock.txt

# Stage 2 — runtime: install from the compiled lock
FROM python:${pythonVersion}-slim
WORKDIR /app
COPY --from=compile /app/requirements.lock.txt .
RUN pip install --no-deps -r requirements.lock.txt
`
}

function renderSingleStage(pythonVersion: string): string {
  return `FROM python:${pythonVersion}-slim
WORKDIR /app
# Python too old for the date-locked compile stage: pip resolves transitive deps at build time.
COPY requirements.lock.txt .
RUN pip install -r requirements.lock.txt
`
}

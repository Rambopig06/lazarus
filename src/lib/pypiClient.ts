import type { PypiNotFoundError, PypiNetworkError } from './types.ts'

// In-memory cache: normalized name → PyPI JSON response
const responseCache = new Map<string, PyPIPackageData>()

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-')
}

export interface PyPIRelease {
  version: string
  uploadTime: string
  yanked: boolean
  requiresPython: string | undefined
  hasWheel: boolean
  hasSdist: boolean
}

export interface PyPIPackageData {
  name: string
  releases: PyPIRelease[]
}

/** Concurrency limiter: at most 6 in-flight requests */
let inFlight = 0
const queue: Array<() => void> = []

function acquireSlot(): Promise<void> {
  if (inFlight < 6) {
    inFlight++
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    queue.push(() => {
      inFlight++
      resolve()
    })
  })
}

function releaseSlot(): void {
  inFlight--
  const next = queue.shift()
  if (next) next()
}

/** Fetch and parse PyPI JSON for a package. Returns cached result if available. */
export async function fetchPyPIData(
  name: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<PyPIPackageData> {
  const key = normalizeName(name)
  if (responseCache.has(key)) return responseCache.get(key)!

  await acquireSlot()
  try {
    const url = `https://pypi.org/pypi/${encodeURIComponent(name)}/json`
    const res = await fetchFn(url)

    if (res.status === 404) {
      throw {
        kind: 'PypiNotFoundError',
        name,
      } satisfies PypiNotFoundError
    }

    if (!res.ok) {
      throw {
        kind: 'PypiNetworkError',
        name,
        status: res.status,
      } satisfies PypiNetworkError
    }

    const json = (await res.json()) as PyPIJsonResponse
    const data = parsePyPIResponse(json)
    responseCache.set(key, data)
    return data
  } finally {
    releaseSlot()
  }
}

export function clearCache(): void {
  responseCache.clear()
}

export function getInFlightCount(): number {
  return inFlight
}

// --- PyPI JSON response types ---

interface PyPIReleaseFile {
  upload_time: string
  yanked: boolean
  filename: string
  packagetype: string
  requires_python?: string | null
}

interface PyPIJsonResponse {
  info: {
    name: string
  }
  releases: Record<string, PyPIReleaseFile[]>
}

export function parsePyPIResponse(json: PyPIJsonResponse): PyPIPackageData {
  const releases: PyPIRelease[] = []

  for (const [version, files] of Object.entries(json.releases)) {
    if (!files || files.length === 0) continue

    // A release is yanked if ALL files are yanked
    const allYanked = files.every((f) => f.yanked)
    // Upload time: earliest file upload time for this release
    const uploadTimes = files.map((f) => f.upload_time).filter(Boolean)
    if (uploadTimes.length === 0) continue
    const uploadTime = uploadTimes.sort()[0]!

    // requires_python: take the first non-empty value from the release's own files,
    // NOT from json.info.requires_python which reflects only the latest release.
    const requiresPython =
      files.map((f) => f.requires_python).find((v) => v != null && v !== '') ?? undefined

    const hasWheel = files.some((f) => f.filename.endsWith('.whl'))
    const hasSdist = files.some(
      (f) => f.packagetype === 'sdist' || f.filename.endsWith('.tar.gz'),
    )

    releases.push({
      version,
      uploadTime,
      yanked: allYanked,
      requiresPython,
      hasWheel,
      hasSdist,
    })
  }

  return { name: json.info.name, releases }
}

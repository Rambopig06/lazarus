import type {
  RepoMeta,
  ValidationError,
  GithubNotFoundError,
  GithubRateLimitError,
} from './types.ts'

const GITHUB_URL_RE =
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\/(?:tree|blob)\/([^/?#]+))?(?:\/[^?#]*)?(?:[?#].*)?$/

export interface ParsedGithubUrl {
  owner: string
  repo: string
  ref?: string
}

/** Parses and validates a GitHub URL. Throws ValidationError on mismatch. */
export function parseGithubUrl(url: string): ParsedGithubUrl {
  const m = GITHUB_URL_RE.exec(url.trim())
  if (!m) {
    throw {
      kind: 'ValidationError',
      message:
        'URL must be https://github.com/{owner}/{repo} with an optional branch, tag, or commit SHA.',
    } satisfies ValidationError
  }
  return {
    owner: m[1]!,
    repo: m[2]!,
    ref: m[3],
  }
}

export interface GithubClientResult<T> {
  data: T
  rateLimitRemaining: number | null
}

function extractRateLimit(headers: Headers): number | null {
  const v = headers.get('X-RateLimit-Remaining')
  return v !== null ? parseInt(v, 10) : null
}

function getToken(explicitToken?: string): string | null {
  if (explicitToken) return explicitToken
  if (typeof sessionStorage !== 'undefined') {
    return sessionStorage.getItem('lazarus_github_token')
  }
  return null
}

function buildHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  const tok = getToken(token)
  if (tok) headers['Authorization'] = `Bearer ${tok}`
  return headers
}

function throwGithubError(status: number, headers: Headers): never {
  if (status === 404) {
    throw {
      kind: 'GithubNotFoundError',
      message:
        'Repository not found or is private. Check the URL or make it public.',
    } satisfies GithubNotFoundError
  }
  if (status === 403 || status === 429) {
    const resetHeader = headers.get('X-RateLimit-Reset')
    const resetTime = resetHeader
      ? new Date(parseInt(resetHeader, 10) * 1000).toISOString()
      : 'unknown'
    throw {
      kind: 'GithubRateLimitError',
      message: `GitHub rate limit reached. Resets at ${resetTime}. Supply a personal access token to continue.`,
      resetTime,
    } satisfies GithubRateLimitError
  }
  throw new Error(`GitHub API error: HTTP ${status}`)
}

export interface RepoInfo {
  defaultBranch: string
  rateLimitRemaining: number | null
}

/** GET /repos/{owner}/{repo} → default branch */
export async function fetchRepoInfo(
  owner: string,
  repo: string,
  token?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<RepoInfo> {
  const url = `https://api.github.com/repos/${owner}/${repo}`
  const res = await fetchFn(url, { headers: buildHeaders(token) })
  if (!res.ok) throwGithubError(res.status, res.headers)
  const json = (await res.json()) as { default_branch: string }
  return {
    defaultBranch: json.default_branch,
    rateLimitRemaining: extractRateLimit(res.headers),
  }
}

export interface CommitInfo {
  sha: string
  date: string // ISO 8601
  rateLimitRemaining: number | null
}

/** GET /repos/{owner}/{repo}/commits/{ref} → sha + committer date */
export async function fetchCommit(
  owner: string,
  repo: string,
  ref: string,
  token?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<CommitInfo> {
  const url = `https://api.github.com/repos/${owner}/${repo}/commits/${ref}`
  const res = await fetchFn(url, { headers: buildHeaders(token) })
  if (!res.ok) throwGithubError(res.status, res.headers)
  const json = (await res.json()) as {
    sha: string
    commit: { committer: { date: string } }
  }
  return {
    sha: json.sha,
    date: json.commit.committer.date,
    rateLimitRemaining: extractRateLimit(res.headers),
  }
}

export interface TreeItem {
  path: string
  type: 'blob' | 'tree'
  sha: string
}

export interface TreeInfo {
  items: TreeItem[]
  truncated: boolean
  rateLimitRemaining: number | null
}

/** GET /repos/{owner}/{repo}/git/trees/{sha}?recursive=1 */
export async function fetchTree(
  owner: string,
  repo: string,
  sha: string,
  token?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<TreeInfo> {
  const url = `https://api.github.com/repos/${owner}/${repo}/git/trees/${sha}?recursive=1`
  const res = await fetchFn(url, { headers: buildHeaders(token) })
  if (!res.ok) throwGithubError(res.status, res.headers)
  const json = (await res.json()) as {
    tree: Array<{ path: string; type: string; sha: string }>
    truncated: boolean
  }
  return {
    items: json.tree.map((item) => ({
      path: item.path,
      type: item.type as 'blob' | 'tree',
      sha: item.sha,
    })),
    truncated: json.truncated,
    rateLimitRemaining: extractRateLimit(res.headers),
  }
}

/** Fetch raw file content from raw.githubusercontent.com */
export async function fetchRawFile(
  owner: string,
  repo: string,
  sha: string,
  path: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<string> {
  const url = `https://raw.githubusercontent.com/${owner}/${repo}/${sha}/${path}`
  const res = await fetchFn(url)
  if (!res.ok) {
    throw new Error(`Failed to fetch ${path}: HTTP ${res.status}`)
  }
  return res.text()
}

/**
 * High-level helper: resolve a RepoInput to a RepoMeta.
 * Uses at most 3 GitHub API calls (repo info, commit, tree).
 */
export async function resolveRepoMeta(
  url: string,
  options: {
    ref?: string
    overrideDate?: string
    token?: string
  } = {},
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ meta: RepoMeta; rateLimitRemaining: number | null }> {
  const parsed = parseGithubUrl(url)
  const { owner, repo } = parsed
  const refFromUrl = parsed.ref ?? options.ref

  let rateLimitRemaining: number | null = null

  const repoInfo = await fetchRepoInfo(owner, repo, options.token, fetchFn)
  rateLimitRemaining = repoInfo.rateLimitRemaining

  const ref = refFromUrl ?? repoInfo.defaultBranch
  const commitInfo = await fetchCommit(owner, repo, ref, options.token, fetchFn)
  rateLimitRemaining = commitInfo.rateLimitRemaining ?? rateLimitRemaining

  const timeOfDeath = options.overrideDate ?? commitInfo.date

  return {
    meta: {
      owner,
      repo,
      defaultBranch: repoInfo.defaultBranch,
      headSha: commitInfo.sha,
      timeOfDeath,
    },
    rateLimitRemaining,
  }
}

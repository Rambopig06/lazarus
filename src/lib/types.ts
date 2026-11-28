// --- Inputs ---

export interface RepoInput {
  url: string
  ref?: string
  overrideDate?: string
  token?: string
}

// --- Stage 1 output ---

export interface RepoMeta {
  owner: string
  repo: string
  defaultBranch: string
  headSha: string
  timeOfDeath: string // ISO 8601 UTC
}

// --- Stage 2 output ---

export interface ParsedRequirement {
  name: string
  specifier: string | null
  source: string
}

// --- Stage 3 output ---

export interface ResolvedPackage {
  name: string
  version: string
  uploadTime: string
  source: string
  yanked: boolean
  requiresPython?: string
}

export type UnresolvedReason =
  | 'not-on-pypi'
  | 'did-not-exist-yet'
  | 'only-yanked'
  | 'pinned-version-yanked'
  | 'python-version-conflict'
  | 'pypi-error'
  | 'system-library-dependency'

export interface UnresolvedPackage {
  name: string
  reason: UnresolvedReason
  detail: string
}

export interface ResolutionResult {
  resolved: ResolvedPackage[]
  unresolved: UnresolvedPackage[]
  pythonVersion: string
}

// --- Stage 5 output ---

export type Severity = 'blocker' | 'warning'
export type Confidence = 'high' | 'medium' | 'low'

export interface CertificateItem {
  package?: string
  reason: UnresolvedReason | 'single-stage-fallback'
  severity: Severity
  detail: string
}

export interface DeathCertificate {
  items: CertificateItem[]
  overallConfidence: Confidence
}

// --- Stage 4 output ---

export interface ResurrectionKit {
  dockerfile: string
  requirementsIn: string
  lockfile: string
  resurrectionMd: string
  uvOneLiner: string
  dockerfileStrategy: 'two-stage' | 'single-stage-fallback'
}

// --- Errors ---

export interface ValidationError {
  kind: 'ValidationError'
  message: string
}

export interface GithubNotFoundError {
  kind: 'GithubNotFoundError'
  message: string
}

export interface GithubRateLimitError {
  kind: 'GithubRateLimitError'
  message: string
  resetTime: string
}

export interface TreeTruncatedError {
  kind: 'TreeTruncatedError'
  message: string
}

export interface PypiNotFoundError {
  kind: 'PypiNotFoundError'
  name: string
}

export interface PypiNetworkError {
  kind: 'PypiNetworkError'
  name: string
  status: number
}

export interface ParseError {
  kind: 'ParseError'
  filename: string
  detail: string
}

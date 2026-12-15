import { redactString } from '../../observability/redactor'
import { classifyGitHubUnavailable } from './api-availability'

// Electron adds an IPC prefix. A failed child process can include the entire query in argv.
export function githubFailureDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const detail = message
    .replace(/^Error invoking remote method 'gh:listWorkItems': (?:Error: )?/, '')
    .trim()
  if (!/^Command failed:/i.test(detail)) {
    return redactString(detail || 'GitHub request failed').slice(0, 400)
  }
  // A trailing CLI hint can obscure the actual failure (e.g. gh auth login).
  const lines = detail
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean)
  const diagnostic =
    lines.find((line) => githubFailureKind(line) !== 'unknown') ??
    lines.find((line) => /^gh:|^HTTP /i.test(line)) ??
    'gh command failed'
  return redactString(diagnostic).slice(0, 400)
}

export function githubFailureKind(detail: string) {
  if (detail.includes('GitHub repository identity is unavailable')) {
    return 'identity'
  }
  const unavailable = classifyGitHubUnavailable(detail)
  if (unavailable) {
    return unavailable
  }
  if (/spawn gh(?:\.exe)? ENOENT|gh: (?:command )?not found/i.test(detail)) {
    return 'missing'
  }
  if (
    /gh auth login|not logged in|authentication required|bad credentials|HTTP 401|invalid token/i.test(
      detail
    )
  ) {
    return 'auth'
  }
  if (
    /HTTP 40[34]|repository not found|could not resolve to a repository|resource not accessible/i.test(
      detail
    )
  ) {
    return 'access'
  }
  return 'unknown'
}

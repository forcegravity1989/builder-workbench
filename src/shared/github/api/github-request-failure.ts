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
  const diagnostic = detail.split(/\r?\n/).slice(1).join('\n').trim()
  return redactString(diagnostic || 'gh command failed').slice(0, 400)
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
    /not logged in|authentication required|bad credentials|HTTP 401|invalid token/i.test(detail)
  ) {
    return 'auth'
  }
  if (
    /HTTP 40[34]|forbidden|permission denied|insufficient scopes?|repository not found|could not resolve to a repository|resource not accessible/i.test(
      detail
    )
  ) {
    return 'access'
  }
  if (/gh auth login/i.test(detail)) {
    return 'auth'
  }
  return 'unknown'
}

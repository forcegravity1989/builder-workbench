import { translate } from '@/i18n/i18n'
import { redactString } from '../../../../../shared/observability/redactor'

export function formatCodeHubFailure(project: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const detail = redactString(message)
    .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
    .replace(/^Command failed: [^\n]*/i, '')
    .trim()
    .slice(0, 400)
  let hint = translate(
    'auto.components.TaskPage.codehubFailureUnknown',
    'Request failed. Check the error below.'
  )
  if (/not installed|not on PATH|ENOENT/i.test(detail)) {
    hint = translate(
      'auto.components.TaskPage.codehubFailureMissing',
      'Cannot find codehub-cli. Check its installation and PATH.'
    )
  } else if (
    /\b401\b|unauthorized|not logged in|auth login|invalid token|未登录|认证失败|登录失效/i.test(
      detail
    )
  ) {
    hint = translate(
      'auto.components.TaskPage.codehubFailureAuth',
      'Authentication failed. Run codehub-cli auth login to sign in again.'
    )
  } else if (/\b403\b|forbidden|permission denied|无权限|权限不足/i.test(detail)) {
    hint = translate(
      'auto.components.TaskPage.codehubFailureAccess',
      'Access denied. Check your account permissions for this project.'
    )
  } else if (/\b404\b|not found/i.test(detail)) {
    hint = translate(
      'auto.components.TaskPage.codehubFailureProject',
      'Project not found. Check the Git remote URL and account permissions.'
    )
  } else if (/timeout|timed out|ENOTFOUND|ECONN|proxy|超时/i.test(detail)) {
    hint = translate(
      'auto.components.TaskPage.codehubFailureNetwork',
      'Connection failed. Check your network and proxy.'
    )
  }
  return `${project} — CodeHub ${hint}${detail ? `\n${detail}` : ''}`
}

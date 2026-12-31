import { TEAM_DIRECTORY_MEMBER_NOT_MATCHED } from './team-directory'

export const TEAM_MEMBER_QUERY_RATE_LIMIT = '查询 WeLink 群成员时触发限流（HTTP 429），请稍后重试。'

export type TeamCollaborationErrorKind =
  | 'rate-limit'
  | 'not-installed'
  | 'cli-incompatible'
  | 'auth'
  | 'member-not-matched'
  | 'permission'
  | 'not-found'
  | 'timeout'
  | 'business'
  | 'network'
  | 'unknown'

export type TeamCollaborationRecoveryAction =
  | 'open-welink-integration'
  | 'open-w3-settings'
  | 'verify-save'
  | 'review-directory'
  | 'retry'
  | null

export type ResolvedTeamCollaborationError = {
  kind: TeamCollaborationErrorKind
  /** User-facing primary reason, or null when unknown should fall back to caller copy. */
  reason: string | null
  /** Suggested one-click recovery action for inline error banners/alerts. */
  action: TeamCollaborationRecoveryAction
  /** Optional copyable CLI command for direct self-service recovery. */
  cliCommand?: string
  /** Technical message with Electron IPC and Error class prefixes stripped. */
  unwrapped: string
}

const IPC_WRAPPER_RE = /^Error invoking remote method '[^']+':\s*/i
const ERROR_PREFIX_RE = /^(?:[A-Z][A-Za-z0-9_]*)?Error:\s*/
const CJK_RE = /[\u4e00-\u9fff]/
const UNKNOWN_WELINK_REPORT_RE = /未识别原因|发送失败\s*[（(]未识别原因[）)]/

function extractRawErrorMessage(error: unknown): string {
  if (typeof error === 'string') {
    return error.trim()
  }
  if (error instanceof Error) {
    return error.message.trim()
  }
  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message.trim()
  }
  return ''
}

/**
 * Strip Electron's `Error invoking remote method '...': ` and leading Error class
 * prefixes so error classification sees the actual underlying failure message.
 */
export function unwrapTeamCollaborationErrorMessage(error: unknown): string {
  let text = extractRawErrorMessage(error)
  if (!text) {
    return ''
  }
  for (let i = 0; i < 6; i += 1) {
    const next = text.replace(ERROR_PREFIX_RE, '').replace(IPC_WRAPPER_RE, '').trim()
    if (next === text) {
      break
    }
    text = next
  }
  return text
}

function isDirectChineseBusinessMessage(text: string): boolean {
  if (!text || text.length > 160 || text.includes('\n')) {
    return false
  }
  if (!CJK_RE.test(text)) {
    return false
  }
  if (UNKNOWN_WELINK_REPORT_RE.test(text)) {
    return false
  }
  // Reject raw diagnostic dumps or stack traces that happen to contain Chinese text.
  if (/\bat\s+\S+\s*\(|https?:\/\/|[A-Z]:\\/.test(text)) {
    return false
  }
  return true
}

function ensureChineseSentencePunctuation(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) {
    return trimmed
  }
  return /[。！？]$/.test(trimmed) ? trimmed : `${trimmed}。`
}

export function resolveTeamCollaborationError(error: unknown): ResolvedTeamCollaborationError {
  const unwrapped = unwrapTeamCollaborationErrorMessage(error)
  if (!unwrapped) {
    return { kind: 'unknown', reason: null, action: 'retry', unwrapped: '' }
  }

  // Exact sentinel thrown by main IPC when the signed-in WeLink user is not in the group roster.
  if (unwrapped.includes(TEAM_DIRECTORY_MEMBER_NOT_MATCHED)) {
    return {
      kind: 'member-not-matched',
      reason: '当前本机 welink-cli 登录账号不在该团队群中，请核对 CLI 登录账号或更换团队群。',
      action: 'open-welink-integration',
      cliCommand: 'welink-cli auth login',
      unwrapped
    }
  }

  // A failed readback can itself be rate-limited. Retrying the write is unsafe.
  if (
    unwrapped.startsWith('未能确认团队目录') ||
    /^群空间未读回(项目变更|所有选中的项目)/.test(unwrapped)
  ) {
    return {
      kind: 'business',
      reason: isDirectChineseBusinessMessage(unwrapped)
        ? unwrapped.replace(/，请(刷新核对后再试|重试)。?$/, '，请先核对保存结果。')
        : '未能确认团队目录是否已保存，请先核对保存结果。',
      action: 'verify-save',
      unwrapped
    }
  }
  if (/^(团队目录刚被其他成员更新|登记来源已变化)/.test(unwrapped)) {
    return {
      kind: 'business',
      reason: unwrapped.startsWith('登记来源')
        ? '登记来源已变化，请查看最新内容。'
        : '团队目录刚被其他成员更新，本次修改未保存。请查看最新内容。',
      action: 'review-directory',
      unwrapped
    }
  }

  // Rate limit must win before network/unknown checks (429 bodies may include endpoint URLs).
  if (
    /接口限流|频率限制|请求过于频繁|限流|\b429\b|too many requests|rate[- ]?limit|frequency control|throttl/i.test(
      unwrapped
    )
  ) {
    return {
      kind: 'rate-limit',
      reason: unwrapped.includes(TEAM_MEMBER_QUERY_RATE_LIMIT)
        ? TEAM_MEMBER_QUERY_RATE_LIMIT
        : 'WeLink 接口触发限流（HTTP 429），请稍等几秒后重试。',
      action: 'retry',
      unwrapped
    }
  }

  if (
    /未检测到\s*welink-cli|welink-cli.*(?:not found|not installed|absent|缺失)|\bENOENT\b.*welink-cli/i.test(
      unwrapped
    )
  ) {
    return {
      kind: 'not-installed',
      reason: '本机未检测到 welink-cli，无法读写团队目录，请前往「设置 → 集成」安装后重试。',
      action: 'open-welink-integration',
      unwrapped
    }
  }

  if (
    /命令参数不兼容|cli-incompatible|arguments? (?:were|was) not expected|unknown (?:option|argument|flag)|folder-list returned (?:no|an invalid|invalid)/i.test(
      unwrapped
    )
  ) {
    return {
      kind: 'cli-incompatible',
      reason: 'Monica 与当前本机 welink-cli 版本不兼容，请更新 Monica 和 welink-cli 后重试。',
      action: 'open-welink-integration',
      unwrapped
    }
  }

  // Timeout is more actionable than generic network failure: tell the user directly.
  if (
    /请求超时|连接超时|响应超时|操作超时|\bETIMEDOUT\b|timed out|timeout|deadline exceeded/i.test(
      unwrapped
    )
  ) {
    return {
      kind: 'timeout',
      reason: 'WeLink 接口响应超时，请检查内网连接后稍后重试。',
      action: 'retry',
      unwrapped
    }
  }

  // Preserve explicit self-contained Chinese business errors from team collaboration logic
  // (e.g. concurrent directory update, already-bound group, identity changed).
  if (
    /请重新打开团队设置|此 WeLink 群已绑定|当前 WeLink 登录身份已变化|暂时无法确认 WeLink 登录身份|群目录已保存，但本机项目类型未更新/.test(
      unwrapped
    )
  ) {
    return {
      kind: 'business',
      reason: ensureChineseSentencePunctuation(unwrapped),
      action: unwrapped.includes('暂时无法确认 WeLink 登录身份')
        ? 'open-welink-integration'
        : 'retry',
      ...(unwrapped.includes('暂时无法确认 WeLink 登录身份')
        ? { cliCommand: 'welink-cli auth login' }
        : {}),
      unwrapped
    }
  }

  if (
    /未登录|登录已过期|登录失效|认证失败|凭据失效|not authenticated|auth login|unauthorized|invalid token|token is empty|\bexpired\b|\b401\b/i.test(
      unwrapped
    )
  ) {
    return {
      kind: 'auth',
      reason:
        '本机 welink-cli 未登录或登录已过期（与客户端 W3 登录相互独立），请前往「设置 → 集成」完成登录或在终端运行 welink-cli auth login 后重试。',
      action: 'open-welink-integration',
      cliCommand: 'welink-cli auth login',
      unwrapped
    }
  }

  if (/群空间\s*ID\s*配置无效|空间不存在或无权限/.test(unwrapped)) {
    return {
      kind: 'not-found',
      reason: 'WeLink 群空间配置无效（空间不存在或无权限），请核对团队绑定或空间权限。',
      action: null,
      unwrapped
    }
  }

  if (
    /无权限|权限不足|没有权限|拒绝访问|禁止访问|\b403\b|forbidden|permission denied|access denied|\bEACCES\b|\bEPERM\b/i.test(
      unwrapped
    )
  ) {
    return {
      kind: 'permission',
      reason: '当前 welink-cli 账号没有该群空间的访问权限，请确认群成员身份或空间权限。',
      action: null,
      unwrapped
    }
  }

  if (
    /空间不存在|目标不存在|文件不存在|群不存在|\b404\b|not found|This file does not exist|This user does not exist|NoSuchUser|NoSuchKey/i.test(
      unwrapped
    )
  ) {
    return {
      kind: 'not-found',
      reason: 'WeLink 群空间或目录不存在，请核对团队绑定配置。',
      action: null,
      unwrapped
    }
  }

  if (
    /无法访问\s*WeLink\s*内网接口|仅内网可达|网络不可用|网络断开|网络连接失败|无法连接|\bENOTFOUND\b|\bECONNREFUSED\b|\bECONNRESET\b|\bEAI_AGAIN\b|getaddrinfo|socket hang up|network error|ERR_NETWORK|fetch failed/i.test(
      unwrapped
    )
  ) {
    return {
      kind: 'network',
      reason: '无法连接 WeLink 内网接口，请确认已接入内网/VPN 且网络代理正常后重试。',
      action: 'retry',
      unwrapped
    }
  }

  if (UNKNOWN_WELINK_REPORT_RE.test(unwrapped)) {
    return { kind: 'unknown', reason: null, action: 'retry', unwrapped }
  }

  if (isDirectChineseBusinessMessage(unwrapped)) {
    return {
      kind: 'business',
      reason: ensureChineseSentencePunctuation(unwrapped),
      action: 'retry',
      unwrapped
    }
  }

  return { kind: 'unknown', reason: null, action: 'retry', unwrapped }
}

export function formatTeamCollaborationError(error: unknown, fallback: string): string {
  return resolveTeamCollaborationError(error).reason ?? fallback
}

export function formatTeamDirectorySaveError(error: unknown): {
  banner: string
  toast: string
} {
  const { reason } = resolveTeamCollaborationError(error)
  if (!reason) {
    return {
      banner: 'WeLink 群空间写入失败，你的修改已保留',
      toast: '修改已保留；检查本机 welink-cli 登录与内网连接后重试保存。'
    }
  }
  const message = reason.includes('修改') ? reason : `${reason}你的修改已保留。`
  return { banner: message, toast: message }
}

export function formatTeamDirectoryRefreshError(error: unknown): {
  banner: string
  toast: string
} {
  const { reason } = resolveTeamCollaborationError(error)
  return {
    banner: reason ? `${reason}当前展示上次缓存数据。` : 'WeLink 同步失败，当前展示上次缓存数据',
    toast: reason ? `${reason}已保留当前页面数据。` : '已保留当前页面数据，可稍后重试。'
  }
}

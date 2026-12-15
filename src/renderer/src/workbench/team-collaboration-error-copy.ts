import type {
  TeamCollaborationFailure,
  TeamCollaborationFailureCode
} from '../../../shared/team-collaboration-failure'
import { notifyWorkbenchError } from './error-feedback'

// Actionable, category-specific copy. Each maps to the correct next step instead of one
// hard-coded "pick the group again" line that may be unrelated to the real cause (#870).
const COPY: Record<TeamCollaborationFailureCode, string> = {
  'not-installed': '未检测到 welink-cli。请到 设置 → 集成 安装后重试。',
  'cli-incompatible':
    '当前 welink-cli 版本与 BW 不兼容。请同时更新 BW 和 welink-cli；仍失败请联系 BW 管理员。',
  auth: 'welink-cli 登录已失效或未登录。请运行 welink-cli auth login 后重试。',
  config: 'WeLink 群空间配置无效（空间不存在或无权限）。请核对所选群与其群空间 ID。',
  'rate-limit': 'WeLink 接口限流，请稍后重试。',
  network:
    '无法访问 WeLink 内网接口。请检查网络，并确认代理绕过（NO_PROXY）已覆盖 clouddrive-kwe.huawei.com 等下载主机后重试。',
  file: '读取文件失败，请重试。',
  unknown:
    '未识别的失败原因。请展开「查看详情」查看原始输出；仍无法解决时，可在 设置 → 隐私 生成诊断包发给支持。',
  'directory-mismatch': '所选群与群空间和已保存的团队目录不匹配。请核对群的群空间 ID 后再试。'
}

function isKnownCode(code: string): code is TeamCollaborationFailureCode {
  return Object.hasOwn(COPY, code)
}

/**
 * User-facing message: known codes map to localized actionable copy; unknown codes (newer host)
 * and uncoded results (older host) fall back to the host's own `error` text without crashing.
 */
export function teamCollaborationFailureText(failure: TeamCollaborationFailure): string {
  if (failure.errorCode && isKnownCode(failure.errorCode)) {
    return COPY[failure.errorCode]
  }
  return failure.error
}

/** Raw CLI/stderr tail for the collapsed 「查看详情」 area; null when the host sent none. */
export function teamCollaborationFailureDetail(failure: TeamCollaborationFailure): string | null {
  return failure.errorDetail ?? null
}

/** Carries the structured failure through throw-based consumers (syncHosts, toast, logging). */
export class TeamCollaborationRequestError extends Error {
  readonly failure: TeamCollaborationFailure
  constructor(failure: TeamCollaborationFailure) {
    super(teamCollaborationFailureText(failure))
    this.name = 'TeamCollaborationRequestError'
    this.failure = failure
  }
}

/**
 * Turn an `{ ok:true } | failure` IPC result into its payload, throwing a
 * `TeamCollaborationRequestError` on failure so callers keep one try/catch path.
 */
export function unwrapTeamCollaborationResult<T extends { ok: true }>(
  result: T | TeamCollaborationFailure
): T {
  if (!result.ok) {
    throw new TeamCollaborationRequestError(result)
  }
  return result
}

/** Toast a failure: category copy plus raw detail, falling back to the caller's hint. */
export function notifyTeamFailure(title: string, cause: unknown, fallback: string): void {
  const failure = cause instanceof TeamCollaborationRequestError ? cause.failure : null
  notifyWorkbenchError(
    title,
    failure ?? cause,
    failure ? teamCollaborationFailureText(failure) : fallback
  )
}

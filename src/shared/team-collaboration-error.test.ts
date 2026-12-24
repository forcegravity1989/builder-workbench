import { describe, expect, it } from 'vitest'
import { TEAM_DIRECTORY_MEMBER_NOT_MATCHED } from './team-directory'
import {
  formatTeamCollaborationError,
  formatTeamDirectoryRefreshError,
  formatTeamDirectorySaveError,
  resolveTeamCollaborationError,
  unwrapTeamCollaborationErrorMessage
} from './team-collaboration-error'

const FALLBACK = '检查 WeLink 连接后重试。'

describe('team-collaboration-error', () => {
  it('strips Electron IPC and nested Error wrappers without losing the core message', () => {
    const ipcError = new Error(
      "Error invoking remote method 'teamCollaboration:readDirectory': WelinkReportError: WeLink 接口限流,请稍后重试。"
    )
    expect(unwrapTeamCollaborationErrorMessage(ipcError)).toBe('WeLink 接口限流,请稍后重试。')

    const nested =
      "Error: Error invoking remote method 'teamCollaboration:writeDirectory': Error: 团队目录刚被其他成员更新。"
    expect(unwrapTeamCollaborationErrorMessage(nested)).toBe('团队目录刚被其他成员更新。')
  })

  it('surfaces rate-limit errors directly for WelinkReportError, HTTP 429, and rate limit wording', () => {
    const samples = [
      new Error(
        "Error invoking remote method 'teamCollaboration:readDirectory': WelinkReportError: WeLink 接口限流,请稍后重试。"
      ),
      new Error('HTTP 429 Too Many Requests from open.inner.welink'),
      new Error('Error: status 429 Frequency Control'),
      'WeLink API rate limit exceeded'
    ]
    for (const sample of samples) {
      const resolved = resolveTeamCollaborationError(sample)
      expect(resolved.kind).toBe('rate-limit')
      expect(resolved.reason).toBe('WeLink 接口限流，请稍后重试。')
      expect(formatTeamCollaborationError(sample, FALLBACK)).toBe('WeLink 接口限流，请稍后重试。')
    }
  })

  it('surfaces auth, permission, not-found, timeout, CLI, and member-not-matched errors', () => {
    expect(
      resolveTeamCollaborationError(
        new Error(
          "Error invoking remote method 'teamCollaboration:readDirectory': WelinkReportError: welink-cli 未登录或登录已过期;请运行 welink-cli auth login 后重试。"
        )
      )
    ).toMatchObject({
      kind: 'auth',
      reason: 'WeLink 登录已失效或未登录，请重新登录 WeLink 后重试。'
    })

    expect(resolveTeamCollaborationError(new Error('HTTP 401 Unauthorized'))).toMatchObject({
      kind: 'auth',
      reason: 'WeLink 登录已失效或未登录，请重新登录 WeLink 后重试。'
    })

    expect(
      resolveTeamCollaborationError(new Error('HTTP 403 Forbidden: permission denied'))
    ).toMatchObject({
      kind: 'permission',
      reason: '没有该 WeLink 群空间的访问权限，请确认群成员身份或空间权限。'
    })

    expect(
      resolveTeamCollaborationError(
        new Error('WelinkReportError: WeLink 群空间 ID 配置无效(空间不存在或无权限);请联系管理员')
      )
    ).toMatchObject({
      kind: 'not-found',
      reason: 'WeLink 群空间配置无效（空间不存在或无权限），请核对团队绑定或空间权限。'
    })

    expect(resolveTeamCollaborationError(new Error('This file does not exist.'))).toMatchObject({
      kind: 'not-found',
      reason: 'WeLink 群空间或目录不存在，请核对团队绑定配置。'
    })

    expect(
      resolveTeamCollaborationError(new Error('Timed out running welink-cli (ETIMEDOUT)'))
    ).toMatchObject({
      kind: 'timeout',
      reason: 'WeLink 响应超时，请稍后重试。'
    })

    expect(
      resolveTeamCollaborationError(
        new Error('WelinkReportError: 未检测到 welink-cli,无法发送;请在 设置 → 集成 安装后重试。')
      )
    ).toMatchObject({
      kind: 'not-installed',
      reason: '未检测到 welink-cli，请在「设置 → 集成」安装后重试。'
    })

    expect(
      resolveTeamCollaborationError(
        new Error('WelinkReportError: Monica 与当前 welink-cli 的命令参数不兼容')
      )
    ).toMatchObject({
      kind: 'cli-incompatible',
      reason: 'Monica 与当前 welink-cli 版本不兼容，请更新 Monica 和 welink-cli 后重试。'
    })

    expect(
      resolveTeamCollaborationError(
        new Error(
          `Error invoking remote method 'teamCollaboration:readDirectory': Error: ${TEAM_DIRECTORY_MEMBER_NOT_MATCHED}`
        )
      )
    ).toMatchObject({
      kind: 'member-not-matched',
      reason: '当前 WeLink 账号不在该团队群中，请确认登录账号或更换团队群。'
    })
  })

  it('preserves explicit Chinese business errors from team collaboration flows', () => {
    const conflict = new Error(
      "Error invoking remote method 'teamCollaboration:writeDirectory': Error: 团队目录刚被其他成员更新，你的修改没有保存。请关闭并重新打开团队设置，核对最新内容后再操作。"
    )
    expect(resolveTeamCollaborationError(conflict)).toMatchObject({
      kind: 'business',
      reason:
        '团队目录刚被其他成员更新，你的修改没有保存。请关闭并重新打开团队设置，核对最新内容后再操作。'
    })

    const alreadyBound = new Error('此 WeLink 群已绑定。')
    expect(formatTeamCollaborationError(alreadyBound, FALLBACK)).toBe('此 WeLink 群已绑定。')

    const identityChanged = new Error('当前 WeLink 登录身份已变化，请重新打开团队设置。')
    expect(formatTeamCollaborationError(identityChanged, FALLBACK)).toBe(
      '当前 WeLink 登录身份已变化，请重新打开团队设置。'
    )
  })

  it('falls back to caller connection copy for network failures and unknown technical errors', () => {
    const networkSamples = [
      new Error('getaddrinfo ENOTFOUND open.inner.welink'),
      new Error('connect ECONNREFUSED 127.0.0.1:443'),
      new Error(
        "Error invoking remote method 'teamCollaboration:readDirectory': WelinkReportError: 无法访问 WeLink 内网接口(上报仅内网可达);请检查网络后重试。"
      )
    ]
    for (const sample of networkSamples) {
      expect(resolveTeamCollaborationError(sample)).toMatchObject({
        kind: 'network',
        reason: null
      })
      expect(formatTeamCollaborationError(sample, FALLBACK)).toBe(FALLBACK)
    }

    const unknownSamples = [
      new Error(
        "Error invoking remote method 'teamCollaboration:readDirectory': WelinkReportError: 发送失败(未识别原因),请稍后重试;仍失败请联系 Monica 管理员。"
      ),
      new Error('query-group-member returned an invalid members payload'),
      null,
      undefined,
      ''
    ]
    for (const sample of unknownSamples) {
      expect(resolveTeamCollaborationError(sample)).toMatchObject({
        kind: 'unknown',
        reason: null
      })
      expect(formatTeamCollaborationError(sample, FALLBACK)).toBe(FALLBACK)
    }
  })

  it('formats save and refresh notices with real causes while preserving local-draft reassurance', () => {
    const rateLimit = new Error(
      "Error invoking remote method 'teamCollaboration:writeDirectory': WelinkReportError: WeLink 接口限流,请稍后重试。"
    )
    expect(formatTeamDirectorySaveError(rateLimit)).toEqual({
      banner: 'WeLink 接口限流，请稍后重试。你的修改已保留。',
      toast: 'WeLink 接口限流，请稍后重试。你的修改已保留。'
    })
    expect(formatTeamDirectoryRefreshError(rateLimit)).toEqual({
      banner: 'WeLink 接口限流，请稍后重试。当前展示上次缓存数据。',
      toast: 'WeLink 接口限流，请稍后重试。已保留当前页面数据。'
    })

    const conflict = new Error(
      '团队目录刚被其他成员更新，你的修改没有保存。请关闭并重新打开团队设置，核对最新内容后再操作。'
    )
    expect(formatTeamDirectorySaveError(conflict)).toEqual({
      banner:
        '团队目录刚被其他成员更新，你的修改没有保存。请关闭并重新打开团队设置，核对最新内容后再操作。',
      toast:
        '团队目录刚被其他成员更新，你的修改没有保存。请关闭并重新打开团队设置，核对最新内容后再操作。'
    })

    const network = new Error('getaddrinfo ENOTFOUND open.inner.welink')
    expect(formatTeamDirectorySaveError(network)).toEqual({
      banner: 'WeLink 群空间写入失败，你的修改已保留',
      toast: '修改已保留；检查 WeLink 连接后重试保存。'
    })
    expect(formatTeamDirectoryRefreshError(network)).toEqual({
      banner: 'WeLink 同步失败，当前展示上次缓存数据',
      toast: '已保留当前页面数据，可稍后重试。'
    })
  })
})

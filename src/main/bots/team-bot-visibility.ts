import type { Bot } from '../../shared/bot-types'
import type { RpcContext } from '../runtime/rpc/core'

/** Old records, including ones with paired approvals, have never opted in. */
export function isTeamBot(bot: Pick<Bot, 'teamVisibility'>): boolean {
  return bot.teamVisibility === 'team'
}

export function teamReadOnly(
  ctx: Pick<RpcContext, 'accessMode' | 'currentPairedAccess' | 'pairedDeviceId'>
): boolean {
  if (ctx.accessMode === 'team-read') {
    return true
  }
  if (ctx.currentPairedAccess) {
    return ctx.currentPairedAccess() !== 'full'
  }
  return ctx.pairedDeviceId !== undefined && ctx.accessMode !== 'full'
}

/** A paired directory is also read by older desktops. Keep their Bot shape, without
 * spreading any Home, project, connector, grants, activity or owner-only fields. */
export function teamBotCard(bot: Bot): Bot {
  return {
    id: bot.id,
    name: bot.name,
    hostId: bot.hostId,
    agent: bot.agent,
    avatar: bot.avatar,
    avatarColor: bot.avatarColor,
    avatarOutfit: bot.avatarOutfit,
    paused: bot.paused,
    teamVisibility: 'team',
    folder: 'team',
    folderWorkspaceId: '',
    chatSessionId: null,
    members: [],
    slack: null,
    linear: null,
    github: null,
    notifications: { needsPermission: false, taskComplete: false, couldNotFinish: false },
    createdAt: 0,
    updatedAt: 0
  }
}

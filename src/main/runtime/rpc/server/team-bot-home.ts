import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import { botOfSession } from '../../../bots/bot-session-tabs'
import type { OrcaRuntimeService } from '../../orca-runtime'
import type { RpcContext } from '../core'
import { teamReadOnly } from '../../../bots/team-bot-visibility'

/** Session inventories and targeted reads share the same owner-only Home boundary. */
export function privateTab(context: RpcContext, worktree: string): boolean {
  return (
    context.callerScope?.kind !== 'bot-share' &&
    teamReadOnly(context) &&
    !!botOfHomeWorkspace(context.runtime.bots.list(), worktree)
  )
}

export function teamBotHomeDenial(runtime: OrcaRuntimeService, params: unknown): string | null {
  if (!params || typeof params !== 'object') {
    return null
  }
  const values = new Map(Object.entries(params))
  const denied = 'This workspace is unavailable.'
  for (const key of ['sessionId', 'orcaSessionId', 'agentSessionId', 'chatSessionId']) {
    const value = values.get(key)
    if (typeof value === 'string' && botOfSession(runtime.bots, value)) {
      return denied
    }
  }
  for (const key of ['folderWorkspaceId', 'workspaceId', 'worktreeId', 'worktree', 'workspace']) {
    const value = values.get(key)
    if (typeof value !== 'string') {
      continue
    }
    const id = value.replace(/^id:/, '')
    const bots = runtime.bots.list()
    if (botOfHomeWorkspace(bots, id) || bots.some((bot) => bot.folderWorkspaceId === id)) {
      return denied
    }
  }
  return null
}

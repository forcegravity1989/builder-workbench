import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import { openBotSession } from '@/components/bots/bot-session-open'
import {
  botHomeParentFor,
  moveUnderParent,
  placementOf,
  restorePlacement
} from '@/components/bots/hand-to-bot/hand-to-bot-workspace'
import { takeOverWorkspace } from '@/lib/bot-catalog'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import {
  getRepoExecutionHostId,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { handOverWorkspace } from '../../../shared/bots/hand-over-workspace'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { Bot } from '../../../shared/bot-types'
import type { Repo } from '../../../shared/repository/repo-types'
import type { Worktree } from '../../../shared/worktree/types'
import type { CreateWorktreeResult } from '../../../shared/worktree/create-types'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { AgentSessionContinuationSource } from '../../../shared/agent-session/conversation-context/agent-session-continuation'

export type CopiedWorktree = CreateWorktreeResult & {
  conversation?: AgentSessionContinuationSource
}
export type CopySession = { id: string; title: string; agent: TuiAgent; hasTranscript: boolean }
export type CopyMemberSessions = { repository: string; sessions: CopySession[] | null }
const pendingImports = new Map<string, string>()

export async function loadWorktreeCopySessions(
  source: Worktree,
  sourceHost: ExecutionHostId,
  signal: AbortSignal,
  memberId?: string
): Promise<CopySession[] | CopyMemberSessions> {
  const target = ipcOrRuntimeTargetForHostId(sourceHost)
  if (!target) {
    throw new Error('来源主机暂不可用。')
  }
  return callRuntimeRpc(
    target,
    'workbench.worktreeCopy.sessions',
    {
      worktree: toRuntimeWorktreeSelector(source.id),
      ...(memberId !== undefined && { memberId })
    },
    { signal, timeoutMs: 150_000 }
  )
}

export async function copyWorktreeToProject(args: {
  source: Worktree
  sourceHost: ExecutionHostId
  memberId?: string
  repo: Repo
  session: string
  full: boolean
  receipt: { importId?: string }
  signal?: AbortSignal
}): Promise<CopiedWorktree> {
  const { source, sourceHost, memberId, repo, session, full, receipt, signal } = args
  const src = ipcOrRuntimeTargetForHostId(sourceHost)
  const dst = ipcOrRuntimeTargetForHostId(getRepoExecutionHostId(repo))
  if (!src || !dst) {
    throw new Error('工作树所在主机暂不可用。')
  }
  const pendingKey = JSON.stringify([
    sourceHost,
    source.id,
    memberId,
    getRepoExecutionHostId(repo),
    repo.id,
    session
  ])
  const finish = async (id: string): Promise<CopiedWorktree> => {
    const result = await callRuntimeRpc<{ copy: CopiedWorktree } | { failure: string }>(
      dst,
      'workbench.worktreeCopy.finish',
      {
        id,
        repo: `id:${repo.id}`
      },
      { timeoutMs: 10 * 60_000 }
    )
    receipt.importId = undefined
    pendingImports.delete(pendingKey)
    if ('failure' in result) {
      throw new Error(result.failure)
    }
    void callRuntimeRpc(dst, 'workbench.worktreeCopy.release', { id, kind: 'import' }).catch(
      () => {}
    )
    return result.copy
  }
  receipt.importId ??= pendingImports.get(pendingKey)
  if (receipt.importId) {
    return finish(receipt.importId)
  }
  const sourceSelector = {
    worktree: toRuntimeWorktreeSelector(source.id),
    ...(memberId !== undefined && { memberId })
  }
  const snapshot = await callRuntimeRpc<{ id: string; length: number } | { failure: string }>(
    src,
    'workbench.worktreeCopy.export',
    { ...sourceSelector, session: session || undefined, full },
    { timeoutMs: 10 * 60_000, signal }
  )
  if ('failure' in snapshot) {
    throw new Error(snapshot.failure)
  }
  let uploadId: string | undefined
  try {
    const upload = await callRuntimeRpc<{ id: string }>(
      dst,
      'workbench.worktreeCopy.beginImport',
      {
        length: snapshot.length
      },
      { signal }
    )
    uploadId = upload.id
    for (let offset = 0; offset < snapshot.length;) {
      signal?.throwIfAborted()
      const { data } = await callRuntimeRpc<{ data: string }>(
        src,
        'workbench.worktreeCopy.read',
        {
          id: snapshot.id,
          offset,
          ...sourceSelector
        },
        { signal }
      )
      const length = (data.length * 3) / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
      if (!length || offset + length > snapshot.length) {
        throw new Error('来源文件传输不完整。')
      }
      await callRuntimeRpc(
        dst,
        'workbench.worktreeCopy.write',
        { id: upload.id, offset, data },
        { signal }
      )
      offset += length
    }
    signal?.throwIfAborted()
    receipt.importId = upload.id
    pendingImports.set(pendingKey, upload.id)
    uploadId = undefined
    return await finish(upload.id)
  } finally {
    await Promise.allSettled([
      callRuntimeRpc(src, 'workbench.worktreeCopy.release', { id: snapshot.id, kind: 'export' }),
      ...(uploadId && !receipt.importId
        ? [
            callRuntimeRpc(dst, 'workbench.worktreeCopy.release', {
              id: uploadId,
              kind: 'import'
            })
          ]
        : [])
    ])
  }
}

export async function handCopiedWorktreeToBot(
  worktree: Worktree,
  repo: Repo,
  bot: Bot,
  agent: TuiAgent,
  goal: string
): Promise<void> {
  const home = botHomeParentFor(worktree, bot)
  if (!home) {
    throw new Error('无法将工作树移到该 Bot 下。')
  }
  const before = placementOf(worktree)
  const host = parseExecutionHostId(getRepoExecutionHostId(repo))
  const environment = host?.kind === 'runtime' ? host.environmentId : undefined
  const computer = useAppStore
    .getState()
    .runtimeEnvironments.find((row) => row.id === environment)?.name
  const result = await handOverWorkspace({
    move: () => moveUnderParent(worktree, home),
    notify: () =>
      takeOverWorkspace(bot, {
        chat: 'new',
        takeOver: {
          workspace: {
            id: worktree.id,
            name: worktree.displayName,
            project: repo.displayName,
            ...(environment ? { environment, computer } : {})
          },
          agents: [getAgentLabel(agent)],
          ...(goal.trim() ? { goal: goal.trim() } : {})
        }
      }),
    restore: () => restorePlacement(worktree, before, folderWorkspaceKey(bot.folderWorkspaceId))
  })
  if (!result.ok) {
    throw result.error
  }
  openBotSession(bot, result.sessionId)
}

import {
  WorktreeCopySource,
  WorktreeCopyExport,
  WorktreeCopyRead,
  WorktreeCopyRelease,
  WorktreeCopyBeginImport,
  WorktreeCopyWrite,
  WorktreeCopyFinish
} from '../../../../shared/rpc-contract/workspaces/worktree-copy-params'
import {
  LOCAL_EXECUTION_HOST_ID,
  getRepoExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isWslUncPath, toLinuxPath } from '../../../../shared/file-access/wsl-paths'
import { versionRepoIdentity } from '../../../../shared/workbench/version-repo-identity'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import {
  copySessionHasTranscript,
  exportCopySession,
  importCopySession,
  listCopySessions
} from '../../../workbench/worktree-copy-session'
import {
  exportWorktreeCopy,
  importWorktreeCopyCommit,
  restoreWorktreeCopy,
  stageWorktreeCopy,
  UnmergedWorktreeCopyError
} from '../../../workbench/worktree-copy-archive'
import {
  createCopyLease,
  discardCopyLease,
  finishCopyExport,
  getCopyLease,
  readCopyChunk,
  readCopyReceipt,
  touchCopyLease,
  writeCopyChunk,
  writeCopyReceipt
} from '../../../workbench/worktree-copy-transfer'
import { defineMethod, notShared, type RpcContext } from '../core'

async function sourceForCopy(worktreeId: string, context: RpcContext) {
  const target = await context.runtime.resolveRuntimeFileTarget(worktreeId)
  const repo = await context.runtime.showRepo(`id:${target.worktree.repoId}`)
  const repository = versionRepoIdentity(repo)
  if (
    !repository ||
    isFolderRepo(repo) ||
    target.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
    (context.accessMode === 'team-read' && repo.projectVisibility !== 'team')
  ) {
    throw new Error('该工作树无法从当前共享主机复制。')
  }
  return { worktree: target.worktree, repository }
}

export const WORKBENCH_WORKTREE_COPY_METHODS = [
  defineMethod({
    name: 'workbench.worktreeCopy.sessions',
    ...notShared('workspace'),
    params: WorktreeCopySource,
    handler: async ({ worktree: selector }, context) => {
      const { worktree } = await sourceForCopy(selector, context)
      const sessions = await listCopySessions(context.runtime, worktree.path, context.signal)
      return sessions.map((row) => ({
        id: row.id,
        title: row.title,
        agent: row.agent,
        supportsSessionOnly: true,
        hasTranscript: copySessionHasTranscript(row)
      }))
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.export',
    ...notShared('workspace'),
    params: WorktreeCopyExport,
    handler: async ({ worktree: selector, session, full, sessionOnly }, context) => {
      const { worktree, repository } = await sourceForCopy(selector, context)
      let allocation: Awaited<ReturnType<typeof createCopyLease>> | undefined
      try {
        allocation = await createCopyLease(context, 'export', 0, selector)
        const { id, lease } = allocation
        const selected = session
          ? (await listCopySessions(context.runtime, worktree.path, context.signal)).find(
              (row) => row.id === session
            )
          : undefined
        if ((sessionOnly || session) && !selected) {
          throw new Error('找不到所选的来源会话。')
        }
        const conversation = selected
          ? await exportCopySession(selected, lease.directory)
          : undefined
        if (full && !conversation?.transcriptPath) {
          throw new Error('来源主机未能读取完整会话记录。')
        }
        await exportWorktreeCopy({
          root: worktree.path,
          scratch: lease.directory,
          name: worktree.displayName,
          repository,
          conversation,
          sessionOnly,
          signal: context.signal
        })
        return {
          id,
          length: await finishCopyExport(id, lease),
          sourceWorkspace: worktree.displayName
        }
      } catch (error) {
        if (allocation) {
          await discardCopyLease(allocation.id, allocation.lease)
        }
        return {
          failure:
            error instanceof UnmergedWorktreeCopyError
              ? error.message
              : '无法读取来源工作树，或复制期间来源发生变化。请重试。',
          sourceWorkspace: worktree.displayName
        }
      }
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.read',
    ...notShared('workspace'),
    params: WorktreeCopyRead,
    handler: async ({ id, offset, worktree }, context) => {
      await sourceForCopy(worktree, context)
      const lease = getCopyLease(context, id, 'export', worktree)
      if (offset >= lease.length) {
        throw new Error('请求的副本位置无效。')
      }
      touchCopyLease(id, lease)
      return { data: await readCopyChunk(lease, offset) }
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.release',
    ...notShared('workspace'),
    params: WorktreeCopyRelease,
    handler: async ({ id, kind }, context) => {
      const lease = getCopyLease(context, id, kind)
      await discardCopyLease(id, lease)
      return null
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.beginImport',
    ...notShared('workspace'),
    params: WorktreeCopyBeginImport,
    handler: async ({ length }, context) => {
      const { id, lease } = await createCopyLease(context, 'import', length)
      lease.busy = false
      touchCopyLease(id, lease)
      return { id, supportsSessionOnly: true }
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.write',
    ...notShared('workspace'),
    params: WorktreeCopyWrite,
    handler: async ({ id, offset, data }, context) => {
      const lease = getCopyLease(context, id, 'import')
      await writeCopyChunk(lease, offset, data)
      touchCopyLease(id, lease)
      return null
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.finish',
    ...notShared('workspace'),
    params: WorktreeCopyFinish,
    handler: async ({ id, repo: selector, baseBranch }, context) => {
      const previous = await readCopyReceipt(context, id)
      if (previous) {
        const worktree = await context.runtime.showManagedWorktree(`id:${previous.worktreeId}`)
        return { copy: { worktree, conversation: previous.conversation } }
      }
      let lease: ReturnType<typeof getCopyLease>
      try {
        lease = getCopyLease(context, id, 'import')
      } catch (error) {
        if (error instanceof Error && error.message === '工作树副本传输已过期，请重试。') {
          return { failure: error.message }
        }
        throw error
      }
      if (lease.completed) {
        return { copy: lease.completed }
      }
      if (lease.offset !== lease.length) {
        throw new Error('工作树副本传输不完整。')
      }
      lease.busy = true
      let receiptWritten = false
      try {
        const repo = await context.runtime.showRepo(selector)
        const manifest = await stageWorktreeCopy(lease.file, lease.directory)
        if (
          isFolderRepo(repo) ||
          getRepoExecutionHostId(repo) !== LOCAL_EXECUTION_HOST_ID ||
          versionRepoIdentity(repo) !== manifest.repository
        ) {
          throw new Error('目标主机上的项目与来源工作树不匹配。')
        }
        const conversation = await importCopySession(manifest.conversation, lease.directory, id)
        const head = manifest.head
        if (head) {
          await importWorktreeCopyCommit(repo.path, lease.directory, head)
        } else if (!conversation) {
          throw new Error('无法准备选中的会话上下文。')
        }
        const created = await context.runtime.createManagedWorktree({
          repoSelector: selector,
          name: `${manifest.name} copy`,
          nameWasGenerated: true,
          baseBranch: head ?? baseBranch,
          setupDecision: 'skip',
          creationId: id,
          navigation: 'caller',
          materializeCheckout: async (path, applyProjectContent) => {
            await (head ? restoreWorktreeCopy(lease.directory, path, head) : applyProjectContent())
            if (isWslUncPath(path) && conversation?.transcriptPath) {
              conversation.transcriptPath = toLinuxPath(conversation.transcriptPath)
            }
            writeCopyReceipt(context, id, { worktreeId: `${repo.id}::${path}`, conversation })
            receiptWritten = true
          }
        })
        lease.completed = { ...created, conversation }
        return { copy: lease.completed }
      } catch (error) {
        if (receiptWritten) {
          throw error
        }
        await discardCopyLease(id, lease)
        return { failure: error instanceof Error ? error.message : '无法创建工作树副本。' }
      } finally {
        lease.busy = false
      }
    }
  })
] as const

import { lstat, realpath } from 'node:fs/promises'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import { hostQualifiedRepoSelector } from '../../workspaces/catalog/runtime-repo-selector'
import { isCanonicalPathContained } from '../../workspaces/task-folder/task-folder-symlink'
import { readCurrentGitRemoteIdentity } from '../../../workspaces/catalog/repo-git-remote-identity'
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
import { defineMethod, type RpcContext } from '../core'

function sourceLeaseKey(worktreeId: string, memberId: string | undefined): string {
  return JSON.stringify([worktreeId, memberId ?? null])
}

async function sourceForCopy(worktreeId: string, memberId: string | undefined, context: RpcContext) {
  const { runtime } = context
  const target = await runtime.resolveRuntimeFileTarget(worktreeId)
  const worktree = target.worktree
  const members = worktree.taskFolderMembers?.filter((member) => member.kind === 'git') ?? []
  if (target.executionHostId !== LOCAL_EXECUTION_HOST_ID || worktree.isArchived) {
    throw new Error('该工作树无法从当前共享主机复制。')
  }
  if (memberId === undefined) {
    if (members.length > 0) {
      throw new Error('请选择要复制的仓库。')
    }
    const repo = await runtime.showRepo(
      hostQualifiedRepoSelector(`id:${worktree.repoId}`, LOCAL_EXECUTION_HOST_ID)
    )
    if (
      isFolderRepo(repo) ||
      (context.accessMode === 'team-read' && repo.projectVisibility !== 'team')
    ) {
      throw new Error('该工作树无法从当前共享主机复制。')
    }
    return {
      worktree,
      path: worktree.path,
      sessionRoot: worktree.path,
      name: worktree.displayName,
      repo
    }
  }
  const member = members.find((entry) => entry.memberId === memberId)
  if (!member || !worktree.taskFolderRoot) {
    throw new Error('找不到所选的来源仓库。')
  }
  const sourcePath = normalizeRuntimePathForComparison(member.sourcePath)
  const repo = runtime.listRepos().find(
    (entry) =>
      !isFolderRepo(entry) &&
      getRepoExecutionHostId(entry) === LOCAL_EXECUTION_HOST_ID &&
      normalizeRuntimePathForComparison(entry.path) === sourcePath &&
      (!member.repoId || entry.id === member.repoId)
  )
  if (context.accessMode === 'team-read' && repo?.projectVisibility !== 'team') {
    throw new Error('该工作树无法从当前共享主机复制。')
  }
  const [checkout, folderRoot, stat] = await Promise.all([
    realpath(member.checkoutPath),
    realpath(worktree.taskFolderRoot),
    lstat(member.checkoutPath)
  ])
  if (!stat.isDirectory() || !isCanonicalPathContained(checkout, folderRoot)) {
    throw new Error('所选仓库不在来源工作区内。')
  }
  return {
    worktree,
    path: member.checkoutPath,
    sessionRoot: context.accessMode === 'team-read' ? member.checkoutPath : worktree.path,
    name: [worktree.displayName, member.displayName].join(' · '),
    repo
  }
}

async function sourceRepository(source: Awaited<ReturnType<typeof sourceForCopy>>): Promise<string> {
  const repository = versionRepoIdentity(await readCurrentGitRemoteIdentity({
    path: source.path,
    kind: 'git',
    gitRemoteIdentity: source.repo?.gitRemoteIdentity
  }))
  if (!repository) {
    throw new Error('无法识别所选工作树的 Git 远端。')
  }
  return repository
}

export const WORKBENCH_WORKTREE_COPY_METHODS = [
  defineMethod({
    name: 'workbench.worktreeCopy.sessions',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeCopySource,
    handler: async ({ worktree: selector, memberId }, context) => {
      const source = await sourceForCopy(selector, memberId, context)
      const repository = memberId === undefined ? null : await sourceRepository(source)
      const sessions = await listCopySessions(context.runtime, source.sessionRoot, context.signal)
        .catch((error) => {
          if (!repository || context.signal?.aborted) {
            throw error
          }
          return null
        })
      const rows = sessions?.map((row) => ({
        id: row.id,
        title: row.title,
        agent: row.agent,
        hasTranscript: copySessionHasTranscript(row)
      })) ?? null
      return repository ? { repository, sessions: rows } : rows
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.export',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeCopyExport,
    handler: async ({ worktree: selector, memberId, session, full }, context) => {
      const source = await sourceForCopy(selector, memberId, context)
      const repository = await sourceRepository(source)
      let allocation: Awaited<ReturnType<typeof createCopyLease>> | undefined
      try {
        allocation = await createCopyLease(context, 'export', 0, sourceLeaseKey(selector, memberId))
        const { id, lease } = allocation
        const selected = session
          ? (await listCopySessions(context.runtime, source.sessionRoot, context.signal)).find(
              (row) => row.id === session
            )
          : undefined
        if (session && !selected) {
          throw new Error('找不到所选的来源会话。')
        }
        const conversation = selected
          ? await exportCopySession(selected, lease.directory)
          : undefined
        if (full && !conversation?.transcriptPath) {
          throw new Error('来源主机未能读取完整会话记录。')
        }
        await exportWorktreeCopy({
          root: source.path,
          scratch: lease.directory,
          name: source.name,
          repository,
          conversation,
          signal: context.signal
        })
        return {
          id,
          length: await finishCopyExport(id, lease),
          sourceWorkspace: source.name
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
          sourceWorkspace: source.name
        }
      }
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.read',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeCopyRead,
    handler: async ({ id, offset, worktree, memberId }, context) => {
      await sourceForCopy(worktree, memberId, context)
      const lease = getCopyLease(context, id, 'export', sourceLeaseKey(worktree, memberId))
      if (offset >= lease.length) {
        throw new Error('请求的副本位置无效。')
      }
      touchCopyLease(id, lease)
      return { data: await readCopyChunk(lease, offset) }
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.release',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeCopyRelease,
    handler: async ({ id, kind }, context) => {
      if (kind === 'import' && context.accessMode === 'team-read') {
        throw new Error('该共享连接只有读取权限。')
      }
      const lease = getCopyLease(context, id, kind)
      await discardCopyLease(id, lease)
      return null
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.beginImport',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeCopyBeginImport,
    handler: async ({ length }, context) => {
      const { id, lease } = await createCopyLease(context, 'import', length)
      lease.busy = false
      touchCopyLease(id, lease)
      return { id }
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.write',
    permission: 'workspace',
    share: 'not-shared',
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
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeCopyFinish,
    handler: async ({ id, repo: selector }, context) => {
      const repoSelector = hostQualifiedRepoSelector(selector, LOCAL_EXECUTION_HOST_ID)
      const previous = await readCopyReceipt(context, id)
      if (previous) {
        const worktree = await context.runtime.showManagedWorktree(
          `id:${previous.worktreeId}`,
          LOCAL_EXECUTION_HOST_ID
        )
        if (selector !== `id:${worktree.repoId}`) {
          throw new Error('目标项目与已完成的副本不匹配。')
        }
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
        const repo = await context.runtime.showRepo(repoSelector)
        const manifest = await stageWorktreeCopy(lease.file, lease.directory)
        if (
          isFolderRepo(repo) ||
          getRepoExecutionHostId(repo) !== LOCAL_EXECUTION_HOST_ID ||
          versionRepoIdentity(await readCurrentGitRemoteIdentity(repo)) !== manifest.repository
        ) {
          throw new Error('目标主机上的项目与来源工作树不匹配。')
        }
        const conversation = await importCopySession(manifest.conversation, lease.directory, id)
        await importWorktreeCopyCommit(repo.path, lease.directory, manifest.head)
        const created = await context.runtime.createManagedWorktree({
          repoSelector,
          name: `${manifest.name} copy`,
          nameWasGenerated: true,
          baseBranch: manifest.head,
          setupDecision: 'skip',
          creationId: id,
          navigation: 'caller',
          materializeCheckout: async (path) => {
            await restoreWorktreeCopy(lease.directory, path, manifest.head)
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

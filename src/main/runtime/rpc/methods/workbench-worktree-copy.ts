import { z } from 'zod'
import {
  LOCAL_EXECUTION_HOST_ID,
  getRepoExecutionHostId
} from '../../../../shared/execution-host/execution-host'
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
  stageWorktreeCopy
} from '../../../workbench/worktree-copy-archive'
import {
  createCopyLease,
  discardCopyLease,
  finishCopyExport,
  getCopyLease,
  readCopyChunk,
  touchCopyLease,
  WORKTREE_COPY_CHUNK_BYTES,
  writeCopyChunk
} from '../../../workbench/worktree-copy-transfer'
import { defineMethod, type RpcContext } from '../core'

const id = z.string().uuid()
const offset = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const repoSelector = z.string().startsWith('id:')
const token = z.object({ id })
const chunk = token.extend({ offset })

async function sourceForCopy(worktreeId: string, context: RpcContext) {
  const target = await context.runtime.resolveRuntimeFileTarget(worktreeId)
  const repo = await context.runtime.showRepo(`id:${target.worktree.repoId}`)
  const repository = repo.gitRemoteIdentity?.canonicalKey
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
    permission: 'workspace',
    params: z.object({ worktree: repoSelector, session: z.string().optional() }),
    handler: async ({ worktree: selector }, context) => {
      const { worktree } = await sourceForCopy(selector, context)
      const sessions = await listCopySessions(context.runtime, worktree.path, context.signal)
      return sessions.map((row) => ({
        id: row.id,
        title: row.title,
        agent: row.agent,
        hasTranscript: copySessionHasTranscript(row)
      }))
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.export',
    permission: 'workspace',
    params: z.object({
      worktree: repoSelector,
      session: z.string().optional(),
      full: z.boolean().optional()
    }),
    handler: async ({ worktree: selector, session, full }, context) => {
      const { worktree, repository } = await sourceForCopy(selector, context)
      const { id, lease } = await createCopyLease(context, 'export', 0, selector)
      try {
        const selected = session
          ? (await listCopySessions(context.runtime, worktree.path, context.signal)).find(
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
          root: worktree.path,
          scratch: lease.directory,
          name: worktree.displayName,
          repository,
          conversation,
          signal: context.signal
        })
        return {
          id,
          length: await finishCopyExport(id, lease),
          sourceWorkspace: worktree.displayName
        }
      } catch {
        await discardCopyLease(id, lease)
        throw new Error('无法读取来源工作树，或复制期间来源发生变化。请重试。')
      }
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.read',
    permission: 'workspace',
    params: chunk.extend({ worktree: repoSelector }),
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
    permission: 'workspace',
    params: token.extend({ kind: z.enum(['export', 'import']) }),
    handler: async ({ id, kind }, context) => {
      const lease = getCopyLease(context, id, kind)
      await discardCopyLease(id, lease)
      return null
    }
  }),
  defineMethod({
    name: 'workbench.worktreeCopy.beginImport',
    permission: 'workspace',
    params: z.object({ length: offset.positive() }),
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
    params: chunk.extend({ data: z.string().max(Math.ceil(WORKTREE_COPY_CHUNK_BYTES / 3) * 4) }),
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
    params: token.extend({ repo: repoSelector }),
    handler: async ({ id, repo: selector }, context) => {
      const lease = getCopyLease(context, id, 'import')
      if (lease.completed) {
        return { copy: lease.completed }
      }
      if (lease.offset !== lease.length) {
        throw new Error('工作树副本传输不完整。')
      }
      lease.busy = true
      let created: Awaited<ReturnType<RpcContext['runtime']['createManagedWorktree']>> | undefined
      try {
        const repo = await context.runtime.showRepo(selector)
        const manifest = await stageWorktreeCopy(lease.file, lease.directory)
        if (
          isFolderRepo(repo) ||
          getRepoExecutionHostId(repo) !== LOCAL_EXECUTION_HOST_ID ||
          repo.gitRemoteIdentity?.canonicalKey !== manifest.repository
        ) {
          throw new Error('目标主机上的项目与来源工作树不匹配。')
        }
        const conversation = await importCopySession(manifest.conversation, lease.directory, id)
        await importWorktreeCopyCommit(repo.path, lease.directory, manifest.head)
        created = await context.runtime.createManagedWorktree({
          repoSelector: selector,
          name: `${manifest.name} copy`,
          nameWasGenerated: true,
          baseBranch: manifest.head,
          setupDecision: 'skip',
          creationId: id,
          navigation: 'caller',
          materializeCheckout: (path) => restoreWorktreeCopy(lease.directory, path, manifest.head)
        })
        lease.completed = { ...created, conversation }
        return { copy: lease.completed }
      } catch (error) {
        if (created) {
          await context.runtime.removeManagedWorktree(`id:${created.worktree.id}`, { force: true })
        }
        await discardCopyLease(id, lease)
        return { failure: error instanceof Error ? error.message : '无法创建工作树副本。' }
      } finally {
        lease.busy = false
      }
    }
  })
] as const

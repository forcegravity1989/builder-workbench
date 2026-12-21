import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const WORKTREE_COPY_CHUNK_BYTES = 192 * 1024
const transferId = lazyZodSchema(() => z.string().uuid())
const offset = lazyZodSchema(() => z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER))
const selector = lazyZodSchema(() => z.string().startsWith('id:'))

export const WorktreeCopySource = lazyZodSchema(() => z.object({ worktree: selector }))
export const WorktreeCopyExport = WorktreeCopySource.extend({
  session: lazyZodSchema(() => z.string().optional()),
  full: lazyZodSchema(() => z.boolean().optional()),
  sessionOnly: lazyZodSchema(() => z.boolean().optional())
})
export const WorktreeCopyRead = WorktreeCopySource.extend({ id: transferId, offset })
export const WorktreeCopyRelease = lazyZodSchema(() =>
  z.object({
    id: transferId,
    kind: z.enum(['export', 'import'])
  })
)
export const WorktreeCopyBeginImport = lazyZodSchema(() => z.object({ length: offset.positive() }))
export const WorktreeCopyWrite = lazyZodSchema(() =>
  z.object({
    id: transferId,
    offset,
    data: z.string().max(Math.ceil(WORKTREE_COPY_CHUNK_BYTES / 3) * 4)
  })
)
export const WorktreeCopyFinish = lazyZodSchema(() =>
  z.object({
    id: transferId,
    repo: selector,
    baseBranch: z.string().min(1).optional()
  })
)

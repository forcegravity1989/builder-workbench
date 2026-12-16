import { z } from 'zod'

export const WORKTREE_COPY_CHUNK_BYTES = 192 * 1024
const transferId = z.string().uuid()
const offset = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const selector = z.string().startsWith('id:')

export const WorktreeCopySource = z.object({ worktree: selector })
export const WorktreeCopyExport = WorktreeCopySource.extend({
  session: z.string().optional(),
  full: z.boolean().optional(),
  sessionOnly: z.boolean().optional()
})
export const WorktreeCopyRead = WorktreeCopySource.extend({ id: transferId, offset })
export const WorktreeCopyRelease = z.object({
  id: transferId,
  kind: z.enum(['export', 'import'])
})
export const WorktreeCopyBeginImport = z.object({ length: offset.positive() })
export const WorktreeCopyWrite = z.object({
  id: transferId,
  offset,
  data: z.string().max(Math.ceil(WORKTREE_COPY_CHUNK_BYTES / 3) * 4)
})
export const WorktreeCopyFinish = z.object({
  id: transferId,
  repo: selector,
  baseBranch: z.string().min(1).optional()
})

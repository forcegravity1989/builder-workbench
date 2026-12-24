import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const WorkbenchWorkspaceSkillPrepareRequest = lazyZodSchema(() =>
  z
    .object({
      repoId: z.string().min(1),
      worktreeId: z.string().min(1),
      hostId: z.string().min(1),
      topic: z.enum(['week-planning', 'version-acceptance', 'metrics-refresh'])
    })
    .strict()
)

export const WorkbenchSkillPrepareRequest = lazyZodSchema(() =>
  z.discriminatedUnion('topic', [
    WorkbenchWorkspaceSkillPrepareRequest,
    z.object({ topic: z.literal('improve-workbench') }).strict()
  ])
)

/** Screen workflows use RPC. Bot templates install their own packages directly. */
export type WorkbenchSkillTopic = z.infer<typeof WorkbenchWorkspaceSkillPrepareRequest>['topic']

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

/** Every topic the workbench skill package carries. Screen entries prepare the first three over
 *  RPC; the bot templates unpack their bundle skills (welink-meeting, and the project bot's six)
 *  from the same archive. */
export type WorkbenchSkillTopic =
  | 'week-planning'
  | 'version-acceptance'
  | 'metrics-refresh'
  | 'welink-meeting'
  | 'project-bot-conduct'
  | 'codehub-issues'
  | 'github-issues'
  | 'group-history'
  | 'onebox-archive'
  | 'repo-research'
  | 'welink-push'

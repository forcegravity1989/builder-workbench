import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const ProjectReviewDirectionRequestSchema = lazyZodSchema(() =>
  z.strictObject({
    repoId: z.string().min(1),
    hostId: z.literal('local'),
    selection: z
      .strictObject({
        target: z.string().min(1),
        publish: z.string().min(1)
      })
      .nullable()
      .optional()
  })
)

export type ProjectReviewDirectionRequest = z.infer<typeof ProjectReviewDirectionRequestSchema>

export type ProjectReviewDirection = {
  remotes: { name: string; repository: string | null; pushRepository: string | null }[]
  target: string | null
  publish: string | null
  sourceRepository: string | null
  targetRepository: string | null
  targetBranch: string | null
  targetTrackingRef?: string | null
  confirmation: string
  manual: boolean
  error: string | null
}

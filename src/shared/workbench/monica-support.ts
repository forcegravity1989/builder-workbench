import { z } from 'zod'
import { BOT_AGENTS } from '../bot-types'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const navigationContext = lazyZodSchema(() =>
  z.strictObject({
    name: z.string().min(1),
    project: z.string().min(1),
    version: z.string().min(1).optional()
  })
)

export type MonicaNavigationContext = z.infer<typeof navigationContext>

export const MonicaSupportRequest = lazyZodSchema(() =>
  z.strictObject({
    agent: z.enum(BOT_AGENTS).optional(),
    navigation: navigationContext.nullable().optional()
  })
)

import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const ProviderKeyHintSchema = lazyZodSchema(() =>
  z.object({
    prefix: z.string().max(8192),
    head: z.string().max(4),
    tail: z.string().max(4),
    hiddenCount: z.number().int().min(1).max(8192)
  })
)

export type ProviderKeyHint = z.infer<typeof ProviderKeyHintSchema>

export function maskProviderKey(key: string | null): ProviderKeyHint | null {
  if (!key) {
    return null
  }
  const scheme = key.match(/^sk-(?:[^-]+-)?/iu)?.[0] ?? ''
  const body = key.slice(scheme.length)
  return {
    prefix: body ? scheme : '',
    head: body.length >= 12 ? body.slice(0, 4) : '',
    tail: body.length >= 12 ? body.slice(-4) : '',
    hiddenCount: !body ? key.length : body.length >= 12 ? body.length - 8 : body.length
  }
}

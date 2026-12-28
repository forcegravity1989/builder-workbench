import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { ProviderEndpoint, ProviderSummary } from './agent-model-connection'
import type { ProviderKeyHint } from './provider-key-mask'

export const providerImportSources = ['claude', 'opencode', 'dsh', 'cc-switch', 'magpie'] as const
export const ProviderImportSourceSchema = lazyZodSchema(() => z.enum(providerImportSources))
export type ProviderImportSource = (typeof providerImportSources)[number]
export type ProviderImportCounts = Record<ProviderImportSource, number | null>
export const maxProviderNameLength = 120
export const maxProviderImportRows = 500

export type ProviderImportEndpoint = Omit<ProviderEndpoint, 'id'>
export type ProviderImportRow = {
  id: string
  endpoints: ProviderImportEndpoint[]
  keyHint: ProviderKeyHint | null
  matchingProviders: { provider: ProviderSummary; sameKey: boolean }[]
}
export type ProviderImportPreview = { token: string; path: string; rows: ProviderImportRow[] }
export type ProviderImportResult = {
  id: string
  name: string
  status: 'added' | 'updated' | 'stale'
}

export const ProviderImportCommitSchema = lazyZodSchema(() => {
  const rowId = z.string().min(1).max(80)
  const row = z.discriminatedUnion('mode', [
    z
      .object({
        id: rowId,
        mode: z.literal('new'),
        name: z.string().trim().min(1).max(maxProviderNameLength),
        copyKey: z.boolean()
      })
      .strict(),
    z
      .object({ id: rowId, mode: z.literal('update'), providerId: z.uuid(), copyKey: z.boolean() })
      .strict()
  ])
  return z
    .object({
      token: z.uuid(),
      rows: z
        .array(row)
        .min(1)
        .max(maxProviderImportRows)
        .refine((rows) => {
          const providers = rows.flatMap((entry) =>
            entry.mode === 'update' ? [entry.providerId] : []
          )
          return (
            new Set(rows.map((entry) => entry.id)).size === rows.length &&
            new Set(providers).size === providers.length
          )
        })
    })
    .strict()
})
export type ProviderImportCommit = z.infer<typeof ProviderImportCommitSchema>

export function providerImportName(url: string): string {
  return new URL(url).hostname.slice(0, maxProviderNameLength)
}

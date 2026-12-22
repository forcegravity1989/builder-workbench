import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { ProviderKeyHintSchema, type ProviderKeyHint } from './provider-key-mask'
import type {
  ProviderImportCommit,
  ProviderImportCounts,
  ProviderImportPreview,
  ProviderImportResult,
  ProviderImportSource
} from './provider-import'
import type { InternalAccountLinkStatus } from './internal-account-link'

export const ProviderProtocolSchema = lazyZodSchema(() =>
  z.enum(['openai-chat', 'openai-responses', 'anthropic', 'gemini'])
)
export type ProviderProtocol = z.infer<typeof ProviderProtocolSchema>

export const ModelConnectionAgentSchema = lazyZodSchema(() =>
  z.enum(['claude', 'opencode', 'opencode2', 'dsh'])
)
export type ModelConnectionAgent = z.infer<typeof ModelConnectionAgentSchema>

export function isOpenCodeModelConnectionAgent(agent: ModelConnectionAgent): boolean {
  return agent === 'opencode' || agent === 'opencode2'
}

export function prioritizeAutoModels<T>(items: readonly T[], id: (item: T) => string): T[] {
  const auto: T[] = []
  const remaining: T[] = []
  for (const item of items) {
    ;(/^auto/iu.test(id(item)) ? auto : remaining).push(item)
  }
  return auto.concat(remaining)
}

export const ModelIdSchema = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .min(1)
    .max(256)
    .refine((id) => !/\p{Cc}/u.test(id), 'Model IDs cannot contain control characters.')
)

export function isOpenCodeModelConnectionId(id: string): boolean {
  // OpenCode uses # for variants and expands brace expressions in JSON config.
  return (
    Boolean(id) &&
    !/[#{}\p{Cc}]/u.test(id) &&
    !['__proto__', 'constructor', 'prototype'].includes(id)
  )
}

const BaseUrlSchema = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .max(2048)
    .refine((value) => {
      try {
        const url = new URL(value)
        return (
          ['https:', 'http:'].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash
        )
      } catch {
        return false
      }
    }, 'Use an HTTP or HTTPS endpoint address without credentials, a query, or a fragment.')
)

export const ProviderEndpointSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().uuid(),
    protocol: ProviderProtocolSchema,
    baseUrl: BaseUrlSchema,
    models: z.array(ModelIdSchema).max(500)
  })
)
export type ProviderEndpoint = z.infer<typeof ProviderEndpointSchema>

export const ProviderModelSchema = lazyZodSchema(() =>
  z.object({
    id: ModelIdSchema,
    protocols: z
      .array(
        z.object({
          protocol: ProviderProtocolSchema,
          source: z.enum(['list', 'test', 'manual']),
          enabled: z.boolean()
        })
      )
      .min(1)
      .max(4)
  })
)
export type ProviderModel = z.infer<typeof ProviderModelSchema>

export function isProviderModelEnabled(
  provider: { catalog?: ProviderModel[] },
  endpoint: ProviderEndpoint,
  model: string
): boolean {
  const source = provider.catalog
    ?.find((item) => item.id === model)
    ?.protocols.find((item) => item.protocol === endpoint.protocol)
  return source?.enabled ?? provider.catalog === undefined
}

export const ProviderCatalogSchema = lazyZodSchema(() =>
  z
    .array(ProviderModelSchema)
    .max(500)
    .refine(
      (catalog) =>
        new Set(catalog.map(({ id }) => id)).size === catalog.length &&
        catalog.every(
          ({ protocols }) =>
            new Set(protocols.map(({ protocol }) => protocol)).size === protocols.length
        ),
      'Model identifiers and their protocol sources must be unique.'
    )
)

const providerFields = () => ({
  name: z.string().trim().min(1).max(120),
  endpoints: z.array(ProviderEndpointSchema).min(1).max(12),
  catalog: ProviderCatalogSchema.optional()
})

const ProviderKeySchema = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .min(1)
    .max(8192)
    .refine(
      (key) => /^[\x21-\x7e]+$/u.test(key),
      'API keys cannot contain spaces, non-ASCII, or control characters.'
    )
)

export const ProviderSaveSchema = lazyZodSchema(() =>
  z
    .object({
      ...providerFields(),
      id: z.string().uuid().optional(),
      expectedRevision: z.number().int().positive().optional(),
      key: ProviderKeySchema.nullable().optional()
    })
    .refine(
      ({ endpoints }) => new Set(endpoints.map(({ id }) => id)).size === endpoints.length,
      'Endpoint identifiers must be unique.'
    )
    .refine(
      ({ endpoints }) =>
        new Set(endpoints.map(({ protocol }) => protocol)).size === endpoints.length,
      'Configure at most one address for each protocol.'
    )
    .refine(
      ({ catalog, endpoints }) =>
        !catalog ||
        endpoints.every((endpoint) =>
          endpoint.models.every((id) =>
            catalog.some(
              (model) =>
                model.id === id &&
                model.protocols.some(({ protocol }) => protocol === endpoint.protocol)
            )
          )
        ),
      'Model protocol provenance must match the configured endpoints.'
    )
)
export type ProviderSave = z.infer<typeof ProviderSaveSchema>

export const ProviderSummarySchema = lazyZodSchema(() =>
  z.object({
    ...providerFields(),
    id: z.string().uuid(),
    revision: z.number().int().positive(),
    keyHint: ProviderKeyHintSchema.nullable(),
    keyConfigured: z.boolean().optional(),
    builtIn: z
      .enum(['pending', 'signed-out', 'expired', 'unassigned', 'failed', 'ready'])
      .optional()
  })
)
export type ProviderSummary = z.infer<typeof ProviderSummarySchema>

export const ProviderRevisionSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().uuid(),
    expectedRevision: z.number().int().positive()
  })
)
export const ProviderDeleteSchema = ProviderRevisionSchema
export const BuiltInProviderSaveSchema = lazyZodSchema(() =>
  ProviderRevisionSchema.extend({
    catalog: ProviderCatalogSchema
  }).strict()
)
export type BuiltInProviderSave = z.infer<typeof BuiltInProviderSaveSchema>
export type BuiltInProviderOption = Pick<ProviderSummary, 'id' | 'name'>

export const ProviderProbeSchema = lazyZodSchema(() =>
  z.object({
    providerId: z.string().uuid().optional(),
    expectedRevision: z.number().int().positive().optional(),
    protocol: ProviderProtocolSchema,
    baseUrl: BaseUrlSchema,
    key: ProviderKeySchema.nullable().optional(),
    model: ModelIdSchema.optional(),
    testRunId: z.string().uuid().optional()
  })
)
export type ProviderProbe = z.infer<typeof ProviderProbeSchema>

export type ProviderProbeResult =
  | { kind: 'model-list'; models: string[] }
  | { kind: 'model-response' }
  | {
      kind:
        | 'cancelled'
        | 'missing-key'
        | 'provider-changed'
        | 'auth'
        | 'no-list'
        | 'rate-limit'
        | 'unavailable'
        | 'invalid-response'
    }

export const ModelConnectionMappingsSchema = lazyZodSchema(() =>
  z
    .object({
      haiku: ModelIdSchema.optional(),
      sonnet: ModelIdSchema.optional(),
      opus: ModelIdSchema.optional(),
      fable: ModelIdSchema.optional(),
      small: ModelIdSchema.optional()
    })
    .strict()
)
export type ModelConnectionMappings = z.infer<typeof ModelConnectionMappingsSchema>

export const ModelConnectionSelectionSchema = lazyZodSchema(() =>
  z.object({
    providerId: z.string().uuid(),
    endpointId: z.string().uuid(),
    model: ModelIdSchema,
    mappings: ModelConnectionMappingsSchema.optional()
  })
)
export type ModelConnectionSelection = z.infer<typeof ModelConnectionSelectionSchema>

export const ModelConnectionPreviewInputSchema = lazyZodSchema(() =>
  z.discriminatedUnion('action', [
    z.object({
      agent: ModelConnectionAgentSchema,
      action: z.literal('apply'),
      automatic: z.literal(true).optional(),
      selection: ModelConnectionSelectionSchema
    }),
    z.object({ agent: ModelConnectionAgentSchema, action: z.literal('disconnect') })
  ])
)
export type ModelConnectionPreviewInput = z.infer<typeof ModelConnectionPreviewInputSchema>
export const ModelConnectionCommitSchema = lazyZodSchema(() =>
  z
    .object({
      token: z.string().uuid()
    })
    .strict()
)
export type ModelConnectionCommitInput = z.infer<typeof ModelConnectionCommitSchema>

export const ModelConnectionSummarySchema = lazyZodSchema(() =>
  ModelConnectionSelectionSchema.extend({
    agent: ModelConnectionAgentSchema,
    providerName: z.string(),
    baseUrl: BaseUrlSchema,
    protocol: ProviderProtocolSchema,
    appliedRevision: z.number().int().positive(),
    managesKey: z.boolean().optional(),
    path: z.string().min(1)
  })
)
export type ModelConnectionSummary = z.infer<typeof ModelConnectionSummarySchema>

export type NativeUnavailableReason =
  | 'not-installed'
  | 'unknown-version'
  | 'launch-override'
  | 'shell-override'
  | 'config-override'
  | 'session-environment'
  | 'unsupported-platform'
  | 'chat'
  | 'unknown'

export type ModelConnectionNotice = {
  kind: 'runtime' | 'route-risk'
  source: string
  message: string
}

export type ModelConnectionInspection =
  | {
      kind: 'ready'
      path: string
      version: string
      protocols: ProviderProtocol[]
      readers: ModelConnectionAgent[]
      models?: string[]
      notices?: ModelConnectionNotice[]
    }
  | { kind: 'unavailable'; reason: NativeUnavailableReason }

export type ModelConnectionCredential =
  | { kind: 'unmanaged' }
  | { kind: 'managed'; path: string; ref?: string }
  | { kind: 'settings'; path: string }
  | { kind: 'environment'; name: string }

export type ModelConnectionDiff = { path: string; text: string; private?: boolean }

export type ModelConnectionPreview = {
  token: string
  action: 'apply' | 'disconnect'
  path: string
  version: string
  readers: ModelConnectionAgent[]
  fields: string[]
  credential: ModelConnectionCredential
  selection: ModelConnectionSummary
  notices?: ModelConnectionNotice[]
  diffs?: ModelConnectionDiff[]
}

export type ModelConnectionError =
  | 'invalid-input'
  | 'conflict'
  | 'missing-key'
  | 'unknown'
  | 'in-use'
  | 'incompatible'
  | 'unavailable'
  | 'stale-preview'
  | 'credential-unverified'
  | 'dsh-selection-unknown'
  | 'dsh-selection-dependent'
  | 'not-found'

export type ModelConnectionResult<T> =
  | { ok: true; value: T }
  | {
      ok: false
      code: ModelConnectionError
      reason?: NativeUnavailableReason
      path?: string
      fields?: string[]
      agents?: ModelConnectionAgent[]
    }

export type ModelConnectionOverview = {
  providers: ProviderSummary[]
  missingBuiltIns: BuiltInProviderOption[]
  connections: ModelConnectionSummary[]
  connectionIssues: Partial<Record<ModelConnectionAgent, 'conflict' | 'credential' | 'unknown'>>
}

export type AxodendronAccountStatus =
  | { kind: 'signed-in'; name: string }
  | { kind: 'signed-out'; expired?: true }
  | { kind: 'cancelled' | 'unavailable' }

export type AxodendronOpenWebResult =
  | { ok: true }
  | { ok: false; reason: 'not-signed-in' | 'open-failed' }

export type PreparedProviderKey = {
  key: string
  keyHint: ProviderKeyHint | null
}

export type ModelConnectionApi = {
  axodendronOpenWeb(): Promise<ModelConnectionResult<AxodendronOpenWebResult>>
  axodendronStatus(): Promise<ModelConnectionResult<AxodendronAccountStatus>>
  axodendronRefresh(): Promise<ModelConnectionResult<AxodendronAccountStatus>>
  onAxodendronStatusChanged(listener: (status: AxodendronAccountStatus) => void): () => void
  axodendronSignIn(): Promise<ModelConnectionResult<AxodendronAccountStatus>>
  axodendronCancelSignIn(): Promise<ModelConnectionResult<null>>
  axodendronSignOut(): Promise<ModelConnectionResult<AxodendronAccountStatus>>
  internalAccountLinkStatus(): Promise<ModelConnectionResult<InternalAccountLinkStatus>>
  internalAccountIdentityConflict(): Promise<ModelConnectionResult<boolean>>
  startInternalAccountLink(): Promise<ModelConnectionResult<InternalAccountLinkStatus>>
  cancelInternalAccountLink(): Promise<ModelConnectionResult<null>>
  onInternalAccountLinkChanged(listener: (status: InternalAccountLinkStatus) => void): () => void
  addBuiltIn(id: string): Promise<ModelConnectionResult<ProviderSummary>>
  saveBuiltIn(input: BuiltInProviderSave): Promise<ModelConnectionResult<ProviderSummary>>
  list(
    scope?: 'providers' | 'refresh-providers'
  ): Promise<ModelConnectionResult<ModelConnectionOverview>>
  retryProviderKey(id: string): Promise<ModelConnectionResult<null>>
  onProviderKeysChanged(listener: (id: string | null) => void): () => void
  readProviderKey(
    input: z.infer<typeof ProviderRevisionSchema>
  ): Promise<ModelConnectionResult<PreparedProviderKey>>
  save(input: ProviderSave): Promise<ModelConnectionResult<ProviderSummary>>
  scanProviderImports(refresh?: boolean): Promise<ModelConnectionResult<ProviderImportCounts>>
  previewProviderImport(
    source: ProviderImportSource
  ): Promise<ModelConnectionResult<ProviderImportPreview>>
  commitProviderImport(
    input: ProviderImportCommit
  ): Promise<ModelConnectionResult<ProviderImportResult[]>>
  removeProvider(input: z.infer<typeof ProviderDeleteSchema>): Promise<ModelConnectionResult<null>>
  startProviderTest(): Promise<ModelConnectionResult<string>>
  stopProviderTest(id: string): Promise<ModelConnectionResult<null>>
  probe(input: ProviderProbe): Promise<ModelConnectionResult<ProviderProbeResult>>
  inspect(agent: ModelConnectionAgent): Promise<ModelConnectionResult<ModelConnectionInspection>>
  preview(
    input: ModelConnectionPreviewInput
  ): Promise<ModelConnectionResult<ModelConnectionPreview>>
  commit(input: ModelConnectionCommitInput): Promise<ModelConnectionResult<null>>
}

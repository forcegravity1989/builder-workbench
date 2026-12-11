import { z } from 'zod'

export const ProviderProtocolSchema = z.enum([
  'openai-chat',
  'openai-responses',
  'anthropic',
  'gemini'
])
export type ProviderProtocol = z.infer<typeof ProviderProtocolSchema>

export const ModelConnectionAgentSchema = z.enum(['claude', 'opencode', 'opencode2', 'dsh'])
export type ModelConnectionAgent = z.infer<typeof ModelConnectionAgentSchema>

export function isOpenCodeModelConnectionAgent(agent: ModelConnectionAgent): boolean {
  return agent === 'opencode' || agent === 'opencode2'
}

export function requiresModelConnectionExit(agent: ModelConnectionAgent): boolean {
  return agent === 'dsh' || isOpenCodeModelConnectionAgent(agent)
}

export const ModelIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine((id) => !/\p{Cc}/u.test(id), 'Model IDs cannot contain control characters.')

export function isOpenCodeModelConnectionId(id: string): boolean {
  // OpenCode uses # for variants and expands brace expressions in JSON config.
  return (
    Boolean(id) &&
    !/[#{}\p{Cc}]/u.test(id) &&
    !['__proto__', 'constructor', 'prototype'].includes(id)
  )
}

const BaseUrlSchema = z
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

export const ProviderEndpointSchema = z.object({
  id: z.string().uuid(),
  protocol: ProviderProtocolSchema,
  baseUrl: BaseUrlSchema,
  models: z.array(ModelIdSchema).min(1).max(500)
})
export type ProviderEndpoint = z.infer<typeof ProviderEndpointSchema>

const ProviderFields = {
  name: z.string().trim().min(1).max(120),
  endpoints: z.array(ProviderEndpointSchema).min(1).max(12)
}

const ProviderKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(8192)
  .refine(
    (key) => /^[\x21-\x7e]+$/u.test(key),
    'API keys cannot contain spaces, non-ASCII, or control characters.'
  )

export const ProviderSaveSchema = z
  .object({
    ...ProviderFields,
    id: z.string().uuid().optional(),
    expectedRevision: z.number().int().positive().optional(),
    key: ProviderKeySchema.optional()
  })
  .refine(
    ({ endpoints }) => new Set(endpoints.map(({ id }) => id)).size === endpoints.length,
    'Endpoint identifiers must be unique.'
  )
export type ProviderSave = z.infer<typeof ProviderSaveSchema>

export const ProviderSummarySchema = z.object({
  ...ProviderFields,
  id: z.string().uuid(),
  revision: z.number().int().positive(),
  keyHint: z.string().max(4)
})
export type ProviderSummary = z.infer<typeof ProviderSummarySchema>

export const ProviderDeleteSchema = z.object({
  id: z.string().uuid(),
  expectedRevision: z.number().int().positive()
})

export const ProviderProbeSchema = z.object({
  providerId: z.string().uuid().optional(),
  expectedRevision: z.number().int().positive().optional(),
  protocol: ProviderProtocolSchema,
  baseUrl: BaseUrlSchema,
  key: ProviderKeySchema.optional(),
  model: ModelIdSchema.optional()
})
export type ProviderProbe = z.infer<typeof ProviderProbeSchema>

export type ProviderProbeResult =
  | { kind: 'model-list'; models: string[] }
  | { kind: 'model-response' }
  | {
      kind:
        | 'missing-key'
        | 'provider-changed'
        | 'auth'
        | 'no-list'
        | 'rate-limit'
        | 'unavailable'
        | 'invalid-response'
    }

export const ModelConnectionSelectionSchema = z.object({
  providerId: z.string().uuid(),
  endpointId: z.string().uuid(),
  model: ModelIdSchema
})
export type ModelConnectionSelection = z.infer<typeof ModelConnectionSelectionSchema>

export const ModelConnectionPreviewInputSchema = z.discriminatedUnion('action', [
  z.object({
    agent: ModelConnectionAgentSchema,
    action: z.literal('apply'),
    selection: ModelConnectionSelectionSchema
  }),
  z.object({ agent: ModelConnectionAgentSchema, action: z.literal('disconnect') })
])
export type ModelConnectionPreviewInput = z.infer<typeof ModelConnectionPreviewInputSchema>
export const ModelConnectionCommitSchema = z.object({
  token: z.string().uuid(),
  openCodeExited: z.boolean().optional(),
  dshExited: z.boolean().optional()
})
export type ModelConnectionCommitInput = z.infer<typeof ModelConnectionCommitSchema>

export const ModelConnectionSummarySchema = ModelConnectionSelectionSchema.extend({
  agent: ModelConnectionAgentSchema,
  providerName: z.string(),
  baseUrl: BaseUrlSchema,
  protocol: ProviderProtocolSchema,
  appliedRevision: z.number().int().positive(),
  path: z.string().min(1)
})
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

export type ModelConnectionInspection =
  | {
      kind: 'ready'
      path: string
      version: string
      protocols: ProviderProtocol[]
      readers: ModelConnectionAgent[]
      models?: string[]
      environmentCredential?: { name: string; available: boolean }
    }
  | { kind: 'unavailable'; reason: NativeUnavailableReason }

export type ModelConnectionCredential =
  | { kind: 'managed'; path: string; ref?: string }
  | { kind: 'environment'; name: string }

export type ModelConnectionPreview = {
  token: string
  action: 'apply' | 'disconnect'
  path: string
  version: string
  readers: ModelConnectionAgent[]
  fields: string[]
  credential: ModelConnectionCredential
  selection: ModelConnectionSummary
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
  | 'disconnect-before-key-change'
  | 'opencode-exit-required'
  | 'dsh-exit-required'
  | 'dsh-selection-unknown'
  | 'dsh-selection-overrides'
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
  connections: ModelConnectionSummary[]
  connectionIssues: Partial<Record<ModelConnectionAgent, 'conflict' | 'credential' | 'unknown'>>
}

export type ModelConnectionApi = {
  list(): Promise<ModelConnectionResult<ModelConnectionOverview>>
  save(input: ProviderSave): Promise<ModelConnectionResult<ProviderSummary>>
  removeProvider(input: z.infer<typeof ProviderDeleteSchema>): Promise<ModelConnectionResult<null>>
  probe(input: ProviderProbe): Promise<ModelConnectionResult<ProviderProbeResult>>
  inspect(agent: ModelConnectionAgent): Promise<ModelConnectionResult<ModelConnectionInspection>>
  preview(
    input: ModelConnectionPreviewInput
  ): Promise<ModelConnectionResult<ModelConnectionPreview>>
  commit(input: ModelConnectionCommitInput): Promise<ModelConnectionResult<null>>
}

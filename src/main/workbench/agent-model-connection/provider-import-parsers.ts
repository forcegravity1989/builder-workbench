import { randomUUID } from 'node:crypto'
import {
  ModelIdSchema,
  ProviderEndpointSchema,
  ProviderSaveSchema,
  type ProviderProtocol
} from '../../../shared/workbench/agent-model-connection'
import type { ProviderImportEndpoint } from '../../../shared/workbench/provider-import'
import { maskProviderKey } from '../../../shared/workbench/provider-key-mask'

export type NativeImportRow = {
  identity: string
  endpoints: ProviderImportEndpoint[]
  key?: string
}
export type RecordValue = Record<string, unknown>

export function isRecordValue(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function object(value: unknown): RecordValue {
  return isRecordValue(value) ? value : {}
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function staticImportKey(value: unknown): string | undefined {
  const key = ProviderSaveSchema.shape.key.safeParse(value)
  if (
    !key.success ||
    !key.data ||
    /[${}]|^%[^%]+%$|^sk-ant-oat|^eyJ[a-z0-9_-]+\./iu.test(key.data)
  ) {
    return undefined
  }
  return key.data
}

/**
 * Monica writes one static provider key into both Claude env fields, and other tools may use either.
 * Distinct static values are distinct provider keys, so each becomes its own import row.
 */
export function claudeStaticKeys(env: RecordValue): string[] {
  return [
    ...new Set(
      [staticImportKey(env.ANTHROPIC_API_KEY), staticImportKey(env.ANTHROPIC_AUTH_TOKEN)].filter(
        (key): key is string => key !== undefined
      )
    )
  ]
}

/** One row per distinguishable static key, like Magpie's multi-key import; keys that mask identically cannot be told apart, so that row imports no credential. */
function keyedRows(
  identity: string,
  endpoints: ProviderImportEndpoint[],
  keys: string[]
): NativeImportRow[] {
  const [key, ...rest] = keys
  if (key === undefined) {
    return [{ identity, endpoints }]
  }
  if (!rest.length) {
    return [{ identity, endpoints, key }]
  }
  if (new Set(keys.map((value) => JSON.stringify(maskProviderKey(value)))).size !== keys.length) {
    return [{ identity, endpoints }]
  }
  return keys.map((value, index) => ({ identity: `${identity}/${index}`, endpoints, key: value }))
}

export function endpoint(
  protocol: ProviderProtocol,
  url: unknown,
  models: unknown[]
): ProviderImportEndpoint[] {
  if (typeof url !== 'string' || /[{}]/u.test(url)) {
    return []
  }
  const ids = [
    ...new Set(
      models.flatMap((value) => {
        const parsed = ModelIdSchema.safeParse(value)
        return parsed.success ? [parsed.data] : []
      })
    )
  ].slice(0, 500)
  const parsed = ProviderEndpointSchema.safeParse({
    id: randomUUID(),
    protocol,
    baseUrl: url,
    models: ids
  })
  return parsed.success ? [{ protocol, baseUrl: parsed.data.baseUrl, models: ids }] : []
}

export function claudeImport(
  value: unknown,
  identity: string,
  protocol: ProviderProtocol = 'anthropic'
): NativeImportRow[] {
  const config = object(value)
  const env = object(config.env)
  const endpoints = endpoint(protocol, env.ANTHROPIC_BASE_URL, [
    config.model,
    env.ANTHROPIC_MODEL,
    env.ANTHROPIC_DEFAULT_HAIKU_MODEL,
    env.ANTHROPIC_DEFAULT_SONNET_MODEL,
    env.ANTHROPIC_DEFAULT_OPUS_MODEL,
    env.ANTHROPIC_DEFAULT_FABLE_MODEL
  ])
  return endpoints.length ? keyedRows(identity, endpoints, claudeStaticKeys(env)) : []
}

const openCodePackages: ReadonlyMap<unknown, ProviderProtocol> = new Map([
  ['@opencode/ai/providers/openai-compatible', 'openai-chat'],
  ['@ai-sdk/openai-compatible', 'openai-chat'],
  ['@ai-sdk/openai', 'openai-responses'],
  ['@ai-sdk/anthropic', 'anthropic'],
  ['@ai-sdk/google', 'gemini']
])

export function openCodeEntry(
  value: unknown,
  identity: string,
  defaults: unknown[] = []
): NativeImportRow[] {
  const provider = object(value)
  const protocol = openCodePackages.get(provider.package ?? provider.npm)
  if (!protocol) {
    return []
  }
  const settings = object(provider.settings ?? provider.options)
  const endpoints = endpoint(protocol, settings.baseURL, [
    ...Object.keys(object(provider.models)),
    ...defaults
  ])
  return endpoints.length ? [{ identity, endpoints, key: staticImportKey(settings.apiKey) }] : []
}

export function openCodeImport(value: unknown): NativeImportRow[] {
  const config = object(value)
  const modern = object(config.providers)
  const providers = { ...object(config.provider), ...modern }
  return Object.entries(providers).flatMap(([id, provider]) =>
    openCodeEntry(
      provider,
      id,
      [config.model, config.small_model].flatMap((model) =>
        typeof model === 'string' && model.startsWith(`${id}/`)
          ? [model.slice(id.length + 1).split('#', 1)[0]]
          : []
      )
    )
  )
}

const magpieProtocols = [
  ['chat', 'openai-chat'],
  ['responses', 'openai-responses'],
  ['anthropic', 'anthropic'],
  ['gemini', 'gemini']
] as const

export function magpieImport(value: unknown): NativeImportRow[] {
  const providers = object(value).providers
  if (!Array.isArray(providers)) {
    throw new Error('Invalid Magpie provider catalog')
  }
  return providers.flatMap((value, ordinal) => {
    const row = object(value)
    if (
      row.account ||
      row.plugin ||
      row.group ||
      row.preset === 'remote-magpie' ||
      row.remoteMagpie ||
      row.accessKeyID ||
      row.sessionToken ||
      row.keysUrl
    ) {
      return []
    }
    const identity = typeof row.id === 'string' ? row.id : String(ordinal)
    const allEndpoints = magpieProtocols.flatMap(([property, protocol]) =>
      endpoint(protocol, row[property], list(row.models))
    )
    if (!allEndpoints.length) {
      return []
    }
    const keys = [{ key: row.key, protocol: row.keyProtocol }, ...list(row.keys).map(object)]
    const seen = new Set<string>()
    const masks = new Set<string>()
    const result = keys.flatMap((entry, index): NativeImportRow[] => {
      const key = staticImportKey(entry.key)
      const scope = magpieProtocols.find(([property]) => property === entry.protocol)?.[1]
      const endpoints = entry.protocol
        ? allEndpoints.filter(({ protocol }) => protocol === scope)
        : allEndpoints
      const match = JSON.stringify([key, endpoints.map(({ protocol }) => protocol)])
      if (!key || !endpoints.length || seen.has(match)) {
        return []
      }
      seen.add(match)
      return [{ identity: `${identity}/${index}`, endpoints, key }]
    })
    // A mask collision cannot give the user a meaningful choice between two keys.
    for (const item of result) {
      const key = item.key!
      const hint = JSON.stringify(maskProviderKey(key))
      if (masks.has(hint)) {
        return [{ identity, endpoints: allEndpoints }]
      }
      masks.add(hint)
    }
    return result.length ? result : [{ identity, endpoints: allEndpoints }]
  })
}

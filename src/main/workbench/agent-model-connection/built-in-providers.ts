import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  prioritizeAutoModels,
  ProviderSaveSchema,
  type BuiltInProviderSave,
  type ProviderEndpoint,
  type ProviderModel,
  type ProviderProbe,
  type ProviderProbeResult,
  type ProviderSummary
} from '../../../shared/workbench/agent-model-connection'
import type { createJianmuAccount } from './jianmu-account'
import { probeModelEndpoint } from './provider-probe'
import {
  ProviderStoreError,
  maskProviderKey,
  type createModelProviderStore,
  type StoredBuiltIn
} from './provider-store'

const specs = [
  {
    id: '1148e1f1-3718-4d19-990a-545900ca8450',
    name: 'AI PDU Coding',
    route: 'internal',
    chat: 'f0ee4815-28de-4e1a-971b-7209895d8895',
    responses: 'd59dcd5f-cbb1-428a-9108-c621b35f6948',
    anthropic: '8394c715-c40d-4464-b0dd-9826089cf90a',
    clusters: ['AI PDU', '内部-黄区']
  },
  {
    id: '4dbf92cb-d364-4b40-87cb-8a240bf25ee1',
    name: 'GTS 专业智能体',
    route: 'gtsllm_agent',
    chat: '7e8cb99d-a34b-4695-a373-c713225f0dd3',
    responses: '55b3c314-7b39-479c-8e84-89f7c52e6f13',
    anthropic: '430eb898-2ccc-4ddb-9e51-b35c17b3f46e',
    clusters: ['cowork', 'cowork-external']
  }
] as const
const safeId = lazyZodSchema(() => z.string().regex(/^[a-z0-9_-]{1,128}$/iu))
const Slot = lazyZodSchema(() => z.object({ id: safeId, credential_api_cluster: z.string() }))
const Listing = lazyZodSchema(() => z.object({ channels: z.array(z.unknown()) }))
const Key = lazyZodSchema(() => z.object({ plaintext: ProviderSaveSchema.shape.key }))
type BuiltIn = (typeof specs)[number]
const Channel = lazyZodSchema(() =>
  z.object({
    channel_id: safeId,
    channel_name: z.string(),
    provisioned_keys: z.array(Slot).optional()
  })
)
const ChannelName = lazyZodSchema(() => Channel.pick({ channel_name: true }))
type Status = NonNullable<ProviderSummary['builtIn']>
type Credential = { status: Status; key: string | null }
const noKey = (status: Exclude<Status, 'ready'>): Credential => ({ status, key: null })

export function selectJianmuSlot(data: unknown, name: string, clusters: readonly string[]) {
  const parsed = Listing.safeParse(data)
  if (!parsed.success) {
    return { kind: 'failed' } as const
  }
  const channels = parsed.data.channels.filter((channel) => {
    const candidate = ChannelName.safeParse(channel)
    return candidate.success && candidate.data.channel_name === name
  })
  if (channels.length > 1) {
    return { kind: 'failed' } as const
  }
  if (!channels.length) {
    return { kind: 'unassigned' } as const
  }
  const matched = Channel.safeParse(channels[0])
  if (!matched.success) {
    return { kind: 'failed' } as const
  }
  const channel = matched.data
  for (const cluster of clusters) {
    const slots =
      channel.provisioned_keys?.filter((slot) => slot.credential_api_cluster === cluster) ?? []
    if (slots.length > 1) {
      return { kind: 'failed' } as const
    }
    if (slots.length === 1) {
      return { kind: 'ready', channel: channel.channel_id, slot: slots[0].id } as const
    }
  }
  return { kind: 'unassigned' } as const
}

function endpointsFor(
  { route, chat, responses, anthropic }: BuiltIn,
  catalog: ProviderModel[] = []
): ProviderEndpoint[] {
  const root = `https://api.maas.gts.huawei.com/${route}`
  const openAIBaseUrl = `${root}/v1`
  const endpoints = [
    { id: chat, protocol: 'openai-chat', baseUrl: openAIBaseUrl },
    { id: responses, protocol: 'openai-responses', baseUrl: openAIBaseUrl },
    { id: anthropic, protocol: 'anthropic', baseUrl: root }
  ] as const
  return endpoints.map((endpoint) => ({
    ...endpoint,
    models: catalog
      .filter(({ protocols }) => protocols.some(({ protocol }) => protocol === endpoint.protocol))
      .map(({ id }) => id)
  }))
}

function summarize(spec: BuiltIn, entry: StoredBuiltIn, credential: Credential): ProviderSummary {
  const catalog = entry.catalog ?? []
  return {
    id: spec.id,
    name: spec.name,
    revision: entry.revision,
    endpoints: endpointsFor(spec, catalog),
    catalog,
    keyHint: maskProviderKey(credential.key),
    keyConfigured: credential.key !== null,
    builtIn: credential.status
  }
}

export function createBuiltInProviders(
  account: ReturnType<typeof createJianmuAccount>,
  store: ReturnType<typeof createModelProviderStore>
) {
  let cached: { owner: number; readAt: number; values: Map<string, Credential> } | undefined
  let refreshing: Promise<void> | undefined
  let initializing: Promise<StoredBuiltIn[]> | undefined
  const find = (id: string) => specs.find((spec) => spec.id === id)

  function invalidate(): void {
    if (cached?.owner !== account.generation()) {
      cached = undefined
    }
  }

  function credential(id: string): Credential {
    invalidate()
    return cached?.values.get(id) ?? noKey('signed-out')
  }

  async function refreshCredentialsNow() {
    const status = await account.status()
    const owner = account.generation()
    const listing =
      status.kind === 'signed-in' ? await account.request('/api/workspace/byok') : null
    const values = await Promise.all(
      specs.map(async (spec): Promise<Credential> => {
        if (listing?.status !== 200) {
          return noKey(
            status.kind === 'signed-out' || listing?.status === 401 ? 'signed-out' : 'failed'
          )
        }
        const selected = selectJianmuSlot(listing.body, spec.name, spec.clusters)
        if (selected.kind !== 'ready') {
          return noKey(selected.kind)
        }
        if (owner !== account.generation()) {
          return noKey('signed-out')
        }
        const response = await account.request(
          `/api/workspace/byok/${selected.channel}/plaintext?slot_id=${selected.slot}`
        )
        const parsed = Key.safeParse(response.body)
        return response.status === 200 && parsed.success && parsed.data.plaintext
          ? { status: 'ready', key: parsed.data.plaintext }
          : noKey(response.status === 401 ? 'signed-out' : 'failed')
      })
    )
    if (owner === account.generation()) {
      cached = {
        owner,
        readAt: Date.now(),
        values: new Map(specs.map(({ id }, index) => [id, values[index]]))
      }
    }
    invalidate()
  }

  async function refreshCredentials() {
    invalidate()
    if (cached && Date.now() - cached.readAt < 15000) {
      return
    }
    refreshing ??= refreshCredentialsNow().finally(() => {
      refreshing = undefined
    })
    await refreshing
  }

  async function discover(spec: BuiltIn): Promise<ProviderModel[]> {
    const key = credential(spec.id).key
    const results = await Promise.all(
      endpointsFor(spec).map(async ({ protocol, baseUrl }) => ({
        protocol,
        result: await probeModelEndpoint({ protocol, baseUrl }, key)
      }))
    )
    const models = new Map<string, ProviderModel>()
    for (const { protocol, result } of results) {
      if (result.kind === 'model-list') {
        for (const id of result.models) {
          const item = models.get(id) ?? { id, protocols: [] }
          item.protocols.push({ protocol, source: 'list', enabled: true })
          models.set(id, item)
        }
      }
    }
    return prioritizeAutoModels([...models.values()], ({ id }) => id).slice(0, 500)
  }

  async function initialize() {
    const entries = await store.listBuiltIns()
    if (entries.length > 0) {
      return entries
    }
    initializing ??= Promise.all(
      specs.map(async (spec) => ({
        id: spec.id,
        revision: 1,
        catalog: await discover(spec)
      }))
    )
      .then(store.initializeBuiltIns)
      .finally(() => {
        initializing = undefined
      })
    return initializing
  }

  async function read(id: string) {
    const spec = find(id)
    const entry = spec && (await store.listBuiltIns()).find((item) => item.id === id)
    if (!entry?.catalog || !spec) {
      return null
    }
    // Reconfirm a cached authenticated identity before using its credential in a native plan or probe.
    if (credential(id).key) {
      await account.status()
    }
    await refreshCredentials()
    const current = credential(id)
    return { ...summarize(spec, entry, current), key: current.key }
  }

  return {
    has: (id: string) => find(id) !== undefined,
    invalidate,
    async list(initializeCatalog = true) {
      await refreshCredentials()
      const entries = await (initializeCatalog ? initialize() : store.listBuiltIns())
      return {
        providers: specs.flatMap((spec) => {
          const entry = entries.find(({ id }) => id === spec.id)
          return entry?.catalog ? [summarize(spec, entry, credential(spec.id))] : []
        }),
        missingBuiltIns: specs.flatMap(({ id, name }) =>
          entries.find((entry) => entry.id === id)?.catalog === null ? [{ id, name }] : []
        )
      }
    },
    read,
    async revealKey(id: string, revision: number): Promise<string> {
      const owner = account.generation()
      if ((await account.status()).kind !== 'signed-in' || owner !== account.generation()) {
        return ''
      }
      await refreshCredentials()
      const entry = (await store.listBuiltIns()).find((item) => item.id === id)
      if (!entry?.catalog || entry.revision !== revision) {
        throw new ProviderStoreError('conflict')
      }
      return owner === account.generation() ? (credential(id).key ?? '') : ''
    },
    async add(id: string) {
      const spec = find(id)
      const entry = spec && (await store.listBuiltIns()).find((item) => item.id === id)
      if (!entry || entry.catalog !== null || !spec) {
        throw new ProviderStoreError('conflict')
      }
      await refreshCredentials()
      const catalog = await discover(spec)
      const next = await store.updateBuiltIn(id, entry.revision, catalog)
      return summarize(spec, next, credential(id))
    },
    async save({ id, expectedRevision, catalog }: BuiltInProviderSave) {
      const spec = find(id)
      const entry = spec && (await store.listBuiltIns()).find((item) => item.id === id)
      if (!entry?.catalog || !spec) {
        throw new ProviderStoreError('conflict')
      }
      const fixed = endpointsFor(spec)
      if (
        catalog.some(({ protocols }) =>
          protocols.some(
            ({ protocol }) => !fixed.some((endpoint) => endpoint.protocol === protocol)
          )
        )
      ) {
        throw new ProviderStoreError('invalid-input')
      }
      const next = await store.updateBuiltIn(id, expectedRevision, catalog)
      return summarize(spec, next, credential(id))
    },
    async remove(id: string, expectedRevision: number) {
      const current = (await store.listBuiltIns()).find((entry) => entry.id === id)
      if (!current?.catalog) {
        throw new ProviderStoreError('conflict')
      }
      await store.updateBuiltIn(id, expectedRevision, null)
    },
    async probe(input: ProviderProbe): Promise<ProviderProbeResult> {
      const provider = input.providerId ? await read(input.providerId) : null
      if (!provider || provider.revision !== input.expectedRevision) {
        return { kind: 'provider-changed' }
      }
      const endpoint = provider.endpoints.find(({ protocol }) => protocol === input.protocol)
      if (input.key !== undefined || !endpoint || input.baseUrl !== endpoint.baseUrl) {
        return { kind: 'invalid-response' }
      }
      if (input.model && !provider.key) {
        return { kind: 'missing-key' }
      }
      const owner = account.generation()
      const result = await probeModelEndpoint({ ...endpoint, model: input.model }, provider.key)
      return owner === account.generation() ? result : { kind: 'provider-changed' }
    },
    async verify(id: string, revision: number, key: string | undefined) {
      if (!find(id)) {
        return true
      }
      const entry = (await store.listBuiltIns()).find((item) => item.id === id)
      return (
        !!entry?.catalog && entry.revision === revision && (credential(id).key ?? undefined) === key
      )
    }
  }
}

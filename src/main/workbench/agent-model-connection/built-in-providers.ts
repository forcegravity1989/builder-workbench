import {
  prioritizeAutoModels,
  type BuiltInProviderSave,
  type PreparedProviderKey,
  type ProviderEndpoint,
  type ProviderModel,
  type ProviderProbe,
  type ProviderProbeResult,
  type ProviderSummary
} from '../../../shared/workbench/agent-model-connection'
import type { createAxodendronAccount } from './axodendron-account'
import { createAxodendronClaudeUpstreamQuotaResolver } from './axodendron-upstream-quota'
import {
  createAxodendronProviderKeys,
  type AxodendronProviderKey
} from './axodendron-provider-keys'
import { probeModelEndpoint } from './provider-probe'
import {
  ProviderStoreError,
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
type BuiltIn = (typeof specs)[number]

export const builtInProviderNames: ReadonlyMap<string, string> = new Map(
  specs.map(({ id, name }) => [id, name])
)

function providerRoot(route: string): string {
  return `https://api.maas.gts.huawei.com/${route}`
}

/** Resolves provider-reported remaining quota for built-in Claude endpoints via the gateway session. */
export function createBuiltInClaudeUpstreamQuotaResolver(
  account: ReturnType<typeof createAxodendronAccount>
) {
  return createAxodendronClaudeUpstreamQuotaResolver(
    account,
    specs.map(({ name, clusters, route }) => ({
      name,
      clusters,
      anthropicBaseUrl: providerRoot(route)
    }))
  )
}

function endpointsFor(
  { route, chat, responses, anthropic }: BuiltIn,
  catalog: ProviderModel[] = []
): ProviderEndpoint[] {
  const root = providerRoot(route)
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

function summarize(
  spec: BuiltIn,
  entry: StoredBuiltIn,
  credential: AxodendronProviderKey
): ProviderSummary {
  const catalog = entry.catalog ?? []
  return {
    id: spec.id,
    name: spec.name,
    revision: entry.revision,
    endpoints: endpointsFor(spec, catalog),
    catalog,
    keyHint: credential.keyHint,
    keyConfigured: credential.key !== null,
    builtIn: credential.status,
    ...(credential.status === 'failed' && credential.failure
      ? { builtInFailure: credential.failure }
      : {})
  }
}

export function createBuiltInProviders(
  account: ReturnType<typeof createAxodendronAccount>,
  store: ReturnType<typeof createModelProviderStore>,
  changed: (id: string | null) => void
) {
  const keys = createAxodendronProviderKeys(account, changed)
  let initializing: Promise<StoredBuiltIn[]> | undefined
  const find = (id: string) => specs.find((spec) => spec.id === id)

  async function warm(knownIdentity = false): Promise<void> {
    await Promise.all(specs.map((spec) => keys.prepare(spec, false, knownIdentity)))
  }

  async function discover(spec: BuiltIn): Promise<ProviderModel[]> {
    await keys.settle(spec.id)
    const key = keys.current(spec.id).key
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
      .then((entries) => {
        changed(specs[0].id)
        return entries
      })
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
    const status = keys.current(id).key ? await account.status() : undefined
    if (status && status.kind !== 'signed-in') {
      if (status.kind === 'proxy-auth-failed') {
        throw new ProviderStoreError('proxy-auth-failed')
      }
      const current = keys.current(id)
      if (current.key) {
        throw new ProviderStoreError('credential-unverified')
      }
      return { ...summarize(spec, entry, current), key: null }
    }
    await keys.settle(spec.id)
    const current = keys.current(id)
    return { ...summarize(spec, entry, current), key: current.key }
  }

  return {
    has: (id: string) => find(id) !== undefined,
    invalidate: keys.invalidate,
    warm,
    async list(initializeCatalog = true, incremental = false, hasCustomProviders = false) {
      let entries: StoredBuiltIn[]
      if (incremental) {
        entries = await store.listBuiltInsPrepared()
        if (initializeCatalog && !entries.length) {
          if (hasCustomProviders) {
            void initialize().catch(() => undefined)
          } else {
            entries = await initialize()
          }
        }
      } else {
        await Promise.all(specs.map(({ id }) => keys.settle(id)))
        entries = await (initializeCatalog ? initialize() : store.listBuiltIns())
      }
      return {
        providers: specs.flatMap((spec) => {
          const entry = entries.find(({ id }) => id === spec.id)
          return entry?.catalog ? [summarize(spec, entry, keys.current(spec.id))] : []
        }),
        missingBuiltIns: specs.flatMap(({ id, name }) =>
          entries.find((entry) => entry.id === id)?.catalog === null ? [{ id, name }] : []
        )
      }
    },
    read,
    async retryKey(id: string): Promise<void> {
      const spec = find(id)
      const entry = spec && (await store.listBuiltIns()).find((item) => item.id === id)
      if (!entry?.catalog || !spec) {
        throw new ProviderStoreError('conflict')
      }
      await keys.prepare(spec, true)
    },
    async revealKey(id: string, revision: number): Promise<PreparedProviderKey> {
      const spec = find(id)
      if (!spec) {
        throw new ProviderStoreError('conflict')
      }
      const owner = account.generation()
      const entry = (await store.listBuiltIns()).find((item) => item.id === id)
      if (!entry?.catalog || entry.revision !== revision || owner !== account.generation()) {
        throw new ProviderStoreError('conflict')
      }
      const prepared = keys.prepared(id)
      if (prepared?.value.status !== 'ready' || !prepared.value.key) {
        if (prepared?.value.status === 'proxy-auth-failed') {
          throw new ProviderStoreError('proxy-auth-failed')
        }
        throw new ProviderStoreError('credential-unverified')
      }
      return {
        key: prepared.value.key,
        keyHint: prepared.value.keyHint
      }
    },
    async add(id: string) {
      const spec = find(id)
      const entry = spec && (await store.listBuiltIns()).find((item) => item.id === id)
      if (!entry || entry.catalog !== null || !spec) {
        throw new ProviderStoreError('conflict')
      }
      const catalog = await discover(spec)
      const next = await store.updateBuiltIn(id, entry.revision, catalog)
      return summarize(spec, next, keys.current(id))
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
      return summarize(spec, next, keys.current(id))
    },
    async remove(id: string, expectedRevision: number) {
      const current = (await store.listBuiltIns()).find((entry) => entry.id === id)
      if (!current?.catalog) {
        throw new ProviderStoreError('conflict')
      }
      await store.updateBuiltIn(id, expectedRevision, null)
    },
    async probe(input: ProviderProbe, cancellation?: AbortSignal): Promise<ProviderProbeResult> {
      if (cancellation?.aborted) {
        return { kind: 'cancelled' }
      }
      const provider = input.providerId ? await read(input.providerId) : null
      if (cancellation?.aborted) {
        return { kind: 'cancelled' }
      }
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
      const result = await probeModelEndpoint(
        { ...endpoint, model: input.model },
        provider.key,
        cancellation
      )
      if (result.kind === 'cancelled') {
        return result
      }
      return owner === account.generation() ? result : { kind: 'provider-changed' }
    },
    async verify(id: string, revision: number, key: string | undefined) {
      if (!find(id)) {
        return true
      }
      const entry = (await store.listBuiltIns()).find((item) => item.id === id)
      const current = keys.current(id)
      return (
        !!entry?.catalog &&
        entry.revision === revision &&
        current.status !== 'pending' &&
        (current.key ?? undefined) === key
      )
    }
  }
}

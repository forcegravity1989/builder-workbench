import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  ProviderSaveSchema,
  type BuiltInKeyFailure,
  type ProviderSummary
} from '../../../shared/workbench/agent-model-connection'
import { SafeBuiltInNetworkErrorCodeSchema } from '../../../shared/workbench/built-in-key-status'
import { maskProviderKey, type ProviderKeyHint } from '../../../shared/workbench/provider-key-mask'
import type { createAxodendronAccount } from './axodendron-account'
import type { AxodendronAccountResponse } from './axodendron-account-request'

const safeId = lazyZodSchema(() => z.string().regex(/^[a-z0-9_-]{1,128}$/iu))
const Slot = lazyZodSchema(() => z.object({ id: safeId, credential_api_cluster: z.string() }))
const Listing = lazyZodSchema(() => z.object({ channels: z.array(z.unknown()) }))
const Key = lazyZodSchema(() => z.object({ plaintext: ProviderSaveSchema.shape.key }))
const Channel = lazyZodSchema(() =>
  z.object({
    channel_id: safeId,
    channel_name: z.string(),
    provisioned_keys: z.array(Slot).optional()
  })
)
const ChannelName = lazyZodSchema(() => Channel.pick({ channel_name: true }))

type Status = NonNullable<ProviderSummary['builtIn']>
type Provider = { id: string; name: string; clusters: readonly string[] }
export type AxodendronProviderKey = {
  status: Status
  key: string | null
  keyHint: ProviderKeyHint | null
  failure?: BuiltInKeyFailure
}
const noKey = (
  status: Exclude<Status, 'ready'>,
  failure?: BuiltInKeyFailure
): AxodendronProviderKey => ({
  status,
  key: null,
  keyHint: null,
  ...(status === 'failed' && failure ? { failure } : {})
})

type ListingSnapshot = { owner: number } & (
  | { kind: 'listed'; body: unknown }
  | { kind: 'signed-out' | 'expired' | 'proxy-auth-failed' }
  | { kind: 'failed'; failure: BuiltInKeyFailure }
)

export function classifyAxodendronRequestFailure(
  response: AxodendronAccountResponse
): BuiltInKeyFailure {
  if (response.timedOut) {
    return { kind: 'timeout' }
  }
  if (response.status === 429) {
    return { kind: 'rate-limit' }
  }
  if (response.status === 403) {
    return { kind: 'forbidden' }
  }
  if (response.status >= 100 && response.status <= 599 && response.status !== 200) {
    return { kind: 'http', status: response.status }
  }
  if (response.status === 200) {
    return { kind: 'invalid-response' }
  }
  const safeCode = response.error
    ? SafeBuiltInNetworkErrorCodeSchema.safeParse(response.error)
    : null
  return safeCode?.success ? { kind: 'network', code: safeCode.data } : { kind: 'network' }
}

export function selectAxodendronSlot(data: unknown, name: string, clusters: readonly string[]) {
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
      return {
        kind: 'ready',
        channel: channel.channel_id,
        slot: slots[0].id,
        cluster
      } as const
    }
  }
  return { kind: 'unassigned' } as const
}

export function createAxodendronProviderKeys(
  account: Pick<
    ReturnType<typeof createAxodendronAccount>,
    'generation' | 'status' | 'snapshot' | 'request' | 'markExpired'
  >,
  changed: (id: string | null) => void
) {
  const records = new Map<string, { owner: number; value: AxodendronProviderKey }>()
  const pending = new Map<string, Promise<void>>()
  let listing: Promise<ListingSnapshot> | undefined

  async function readListing(knownIdentity: boolean): Promise<ListingSnapshot> {
    const status = knownIdentity ? account.snapshot() : await account.status()
    const owner = account.generation()
    if (status.kind === 'signed-out') {
      return { kind: status.expired ? 'expired' : 'signed-out', owner }
    }
    if (status.kind === 'proxy-auth-failed') {
      return { kind: 'proxy-auth-failed', owner }
    }
    if (status.kind !== 'signed-in') {
      return { kind: 'failed', owner, failure: { kind: 'account-unconfirmed' } }
    }
    const response = await account.request('/api/workspace/byok')
    if (response.proxyAuthenticationFailed) {
      return { kind: 'proxy-auth-failed', owner }
    }
    if (response.status === 200 && response.body !== undefined) {
      return { kind: 'listed', owner, body: response.body }
    }
    if (response.status === 401) {
      account.markExpired(owner)
      return { kind: 'expired', owner }
    }
    return {
      kind: 'failed',
      owner,
      failure: classifyAxodendronRequestFailure(response)
    }
  }

  function loadListing(knownIdentity: boolean): Promise<ListingSnapshot> {
    if (!listing) {
      const job = readListing(knownIdentity).finally(() => {
        if (listing === job) {
          listing = undefined
        }
      })
      listing = job
    }
    return listing
  }

  async function readKey(
    provider: Provider,
    snapshot: ListingSnapshot
  ): Promise<AxodendronProviderKey> {
    if (snapshot.kind !== 'listed') {
      return snapshot.kind === 'failed' ? noKey('failed', snapshot.failure) : noKey(snapshot.kind)
    }
    if (snapshot.owner !== account.generation()) {
      return noKey('signed-out')
    }
    const selected = selectAxodendronSlot(snapshot.body, provider.name, provider.clusters)
    if (selected.kind !== 'ready') {
      return selected.kind === 'failed'
        ? noKey('failed', { kind: 'invalid-response' })
        : noKey(selected.kind)
    }
    const response = await account.request(
      `/api/workspace/byok/${selected.channel}/plaintext?slot_id=${selected.slot}`
    )
    if (response.proxyAuthenticationFailed) {
      return noKey('proxy-auth-failed')
    }
    if (response.status === 401) {
      account.markExpired(snapshot.owner)
      return noKey('expired')
    }
    if (response.status !== 200) {
      return noKey('failed', classifyAxodendronRequestFailure(response))
    }
    const parsed = Key.safeParse(response.body)
    const key = parsed.success ? parsed.data.plaintext : null
    return key
      ? { status: 'ready', key, keyHint: maskProviderKey(key) }
      : noKey('failed', { kind: 'invalid-response' })
  }

  function prepared(id: string) {
    const owner = account.generation()
    const record = records.get(id)
    if (record && record.owner === owner) {
      return record
    }
    records.delete(id)
    return undefined
  }

  function current(id: string): AxodendronProviderKey {
    const record = prepared(id)
    if (record) {
      return record.value
    }
    const accountState = account.snapshot()
    if (!pending.has(id) && accountState.kind === 'signed-out') {
      return noKey(accountState.expired ? 'expired' : 'signed-out')
    }
    return noKey('pending')
  }

  function prepare(provider: Provider, force = false, knownIdentity = false): Promise<void> {
    const owner = account.generation()
    const existing = pending.get(provider.id)
    if (existing) {
      return existing
    }
    if (!force && prepared(provider.id)) {
      return Promise.resolve()
    }
    records.delete(provider.id)
    const job = loadListing(knownIdentity)
      .then(async (snapshot) => {
        if (pending.get(provider.id) !== job || snapshot.owner !== account.generation()) {
          return
        }
        const value = await readKey(provider, snapshot)
        if (pending.get(provider.id) === job && snapshot.owner === account.generation()) {
          records.set(provider.id, { owner: snapshot.owner, value })
        }
      })
      .catch(() => {
        if (pending.get(provider.id) === job && owner === account.generation()) {
          records.set(provider.id, { owner, value: noKey('failed', { kind: 'network' }) })
        }
      })
      .finally(() => {
        if (pending.get(provider.id) === job) {
          pending.delete(provider.id)
          changed(provider.id)
        }
      })
    pending.set(provider.id, job)
    return job
  }

  return {
    current,
    prepared,
    prepare,
    settle: (id: string) => pending.get(id) ?? Promise.resolve(),
    invalidate() {
      records.clear()
      pending.clear()
      listing = undefined
      changed(null)
    }
  }
}

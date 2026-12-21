import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as BotHosts from '@/lib/bot-hosts'
import { RuntimeRpcDeadlineError } from '@/runtime/rpc/calls/abortable-runtime-environment-call'
import { createBotHostRead } from './bot-host-read-store'

type Call = {
  botId: string
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
}
const calls: Call[] = []

type BotHostsModule = typeof BotHosts
vi.mock('@/lib/bot-hosts', async (importOriginal) => ({
  ...(await importOriginal<BotHostsModule>()),
  callBotRpc: (bot: { id?: string }, _method: string, params: { botId?: string }) =>
    new Promise((resolve, reject) =>
      calls.push({ botId: params?.botId ?? bot.id ?? '', resolve, reject })
    )
}))

const BOT_A = { hostId: 'local' as const, id: 'bot-a' }
const BOT_B = { hostId: 'local' as const, id: 'bot-b' }
const KEY_A = 'local\u0000bot-a'
const KEY_B = 'local\u0000bot-b'

type ListValue = { items: string[] }

function makeKeptRead() {
  return createBotHostRead<ListValue>(
    'bots.items.owner.list',
    (result: ListValue) => result,
    'read failed',
    ['items'],
    0,
    20
  )
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve()
  }
}

beforeEach(() => {
  calls.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('bot-host-read-store timeout, retry, SWR cache, and bot-switch race guard', () => {
  it('exits loading into timeout failed state and recovers on retry', async () => {
    const read = makeKeptRead()
    const unsubscribe = read.subscribe(BOT_A, () => {})
    read.request(BOT_A)
    await flush()
    expect(read.state(KEY_A)).toBe('loading')
    expect(calls).toHaveLength(1)

    calls[0].reject(new RuntimeRpcDeadlineError('bots.items.owner.list'))
    await flush()
    expect(read.state(KEY_A)).toBe('failed')
    expect(read.timedOut(KEY_A)).toBe(true)
    expect(read.snapshot(KEY_A)).toBeNull()

    // Clicking retry clears failure immediately and transitions back to loading, then ready on success.
    read.request(BOT_A)
    await flush()
    expect(calls).toHaveLength(2)
    expect(read.state(KEY_A)).toBe('loading')
    expect(read.timedOut(KEY_A)).toBe(false)

    calls[1].resolve({ items: ['item-1'] })
    await flush()
    expect(read.state(KEY_A)).toBe('ready')
    expect(read.timedOut(KEY_A)).toBe(false)
    expect(read.snapshot(KEY_A)).toEqual({ items: ['item-1'] })
    unsubscribe()
  })

  it('keeps SWR cached items visible on reopen and preserves them when background refresh times out', async () => {
    const read = makeKeptRead()
    const unsub1 = read.subscribe(BOT_A, () => {})
    read.request(BOT_A)
    await flush()
    calls[0].resolve({ items: ['cached-item'] })
    await flush()
    expect(read.snapshot(KEY_A)).toEqual({ items: ['cached-item'] })
    unsub1()

    // Reopen Bot A: cached items stay immediately visible while background refresh runs.
    const unsub2 = read.subscribe(BOT_A, () => {})
    expect(read.snapshot(KEY_A)).toEqual({ items: ['cached-item'] })
    expect(read.state(KEY_A)).toBe('ready')
    expect(read.landed(KEY_A)).toBe(false)

    read.request(BOT_A)
    await flush()
    expect(read.pending(KEY_A)).toBe(true)
    expect(read.snapshot(KEY_A)).toEqual({ items: ['cached-item'] })

    // Background refresh times out: cached items remain intact with stale timeout flag.
    calls[1].reject(new RuntimeRpcDeadlineError('bots.items.owner.list'))
    await flush()
    expect(read.snapshot(KEY_A)).toEqual({ items: ['cached-item'] })
    expect(read.state(KEY_A)).toBe('ready')
    expect(read.refreshFailed(KEY_A)).toBe(true)
    expect(read.timedOut(KEY_A)).toBe(true)
    unsub2()
  })

  it('ignores stale late response from a previous bot after switching away', async () => {
    const read = makeKeptRead()
    const unsubA = read.subscribe(BOT_A, () => {})
    read.request(BOT_A)
    await flush()
    expect(calls).toHaveLength(1)
    expect(calls[0].botId).toBe('bot-a')

    // User switches away from Bot A to Bot B before Bot A resolves.
    unsubA()
    const unsubB = read.subscribe(BOT_B, () => {})
    read.request(BOT_B)
    await flush()
    expect(calls).toHaveLength(2)
    expect(calls[1].botId).toBe('bot-b')

    // Late response from Bot A arrives after unmount: must be ignored and not pollute cache.
    calls[0].resolve({ items: ['stale-a'] })
    await flush()
    expect(read.snapshot(KEY_A)).toBeNull()

    calls[1].resolve({ items: ['fresh-b'] })
    await flush()
    expect(read.snapshot(KEY_B)).toEqual({ items: ['fresh-b'] })
    unsubB()
  })
})

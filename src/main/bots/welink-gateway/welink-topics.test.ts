import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, it, vi } from 'vitest'
import { WelinkBotDriver } from './welink-bot-driver'
import { chatInvoke, createDriverDeps, SEND } from './welink-bot-driver.test-support'
import { writeWelinkGroupParallel } from './welink-group-mode'
function setup() {
  const folder = mkdtempSync(join(tmpdir(), 'smart-'))
  writeWelinkGroupParallel('bot-1', 'smart', folder)
  const sent: unknown[] = []
  const deps = createDriverDeps(folder, sent, [])
  const route = vi.fn(async (_bot: unknown, _prompt: string) =>
    JSON.stringify({ destination: 'NEW', delivery: 'followup' })
  )
  deps.generateRoute = route
  deps.turnRunning = () => true
  let count = 0
  const start = vi.fn(async () => ({ ...SEND, sessionId: `s${++count}` }))
  deps.sessions.startConversation = start
  const deliver = vi
    .spyOn(deps.sessions, 'sendToSession')
    .mockImplementation(async (_, sessionId) => ({ ...SEND, sessionId }))
  const finishes: (() => void)[] = []
  deps.watchTurns = async () => ({
    next: () => new Promise<never>((_, reject) => finishes.push(() => reject(new Error('ended')))),
    dispose: () => {}
  })
  let driver = new WelinkBotDriver(deps)
  const ask = (text: string, sender = 'alice', group = 'one') => {
    const input = chatInvoke(text, group)
    return driver.handleInvoke({ ...input, payload: { ...input.payload, sendUserAccount: sender } })
  }
  const restart = () => {
    driver.dispose()
    deps.conversations = createDriverDeps(folder, sent, []).conversations
    driver = new WelinkBotDriver(deps)
  }
  onTestFinished(() => {
    driver.dispose()
    rmSync(folder, { recursive: true, force: true })
  })
  return { deps, ask, route, start, deliver, folder, sent, restart, finishes }
}

it('limits peer corrections and cancellation to a validated group topic', async () => {
  const { ask, route, start, deliver, deps } = setup()
  const stop = vi.spyOn(deps, 'stopTurn')
  await Promise.all([ask('预算'), ask('排期')])
  expect(start).toHaveBeenCalledTimes(2)
  route.mockClear()
  await ask('外群消息', 'alice', 'two')
  expect(route).not.toHaveBeenCalled()
  route.mockResolvedValueOnce('{"destination":"s1","delivery":"steer"}')
  await ask('未知目标')
  expect(start).toHaveBeenCalledTimes(2)
  expect(deliver).not.toHaveBeenCalled()
  route.mockResolvedValueOnce('{"destination":"2","delivery":"steer"}')
  await ask('预算按美元', 'bob')
  expect(deliver.mock.calls[0]?.[1]).toBe('s1')
  expect(deliver.mock.calls[0]?.[3]?.steer).toBe(true)
  route.mockResolvedValueOnce('{"destination":"1","delivery":"inject"}')
  await ask('仅供参考汇率7')
  await ask('/cancel')
  expect(stop).toHaveBeenCalledWith('s1')
})

it('delivers a queued followup once to its original session after a thirteenth topic opens', async () => {
  for (const count of [10, 11]) {
    const { ask, route, finishes, deliver, deps } = setup()
    for (let i = 1; i <= 12; i++) {
      await ask(`topic ${i}`)
      if (i > 1) {
        finishes[i - 1]!()
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
    }
    deps.turnRunning = (id) => id === 's1' || id === 's13'
    for (let i = 0; i < count; i++) {
      route.mockResolvedValueOnce(
        JSON.stringify({ destination: String(i + 1), delivery: 'inject' })
      )
      await ask(`context ${i}`)
    }
    await ask('topic 13')
    route.mockResolvedValueOnce(
      JSON.stringify({ destination: String(count === 10 ? 12 : 13), delivery: 'steer' })
    )
    await ask('correct first')
    expect(route.mock.calls.at(-1)?.[1]).toContain('"first":"topic 1"')
    expect(deliver).toHaveBeenCalledTimes(1)
    expect(deliver.mock.calls[0]?.[1]).toBe('s1')
    expect(deliver.mock.calls[0]?.[3]?.steer).toBe(true)
    const entry = deps.conversations.resolvePushTarget('one')
    expect(typeof entry === 'object' && entry.topics?.filter((t) => t.pending).length).toBe(count)
  }
  const { ask, route, start, finishes, deliver, deps, sent } = setup()
  for (let i = 1; i <= 12; i++) {
    await ask(`topic ${i}`, `user${i}`)
    if (i >= 2 && i <= 9) {
      finishes[i - 1]!()
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
  }
  expect(start).toHaveBeenCalledTimes(12)
  await ask('topic 13')
  route.mockResolvedValueOnce('{"destination":"10","delivery":"followup"}')
  await ask('stale third')
  route.mockResolvedValueOnce('{"destination":"12","delivery":"followup"}')
  await ask('continue first')
  route.mockResolvedValueOnce('{"destination":"11","delivery":"followup"}')
  await ask('continue second')
  expect(deliver).not.toHaveBeenCalled()
  finishes[9]!()
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(13))
  deps.turnRunning = (id) => id !== 's3'
  const host = {
    deps: {
      store: { getConversation: () => ({ provider: 'codex', currentFence: 7 }) },
      agents: { capabilities: () => ({ compact: true }) }
    },
    conversationCommand: async () => ({ ok: true, value: { state: 'completed' } })
  }
  type Host = NonNullable<ReturnType<typeof deps.sessionHost>>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This /clear test only uses the conversation lookup, capabilities and command stubs above.
  deps.sessionHost = () => host as unknown as Host
  await ask('/clear', 'user3')
  finishes[10]!()
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(1))
  expect(deliver.mock.calls[0]?.[1]).toBe('s1')
  expect(JSON.stringify(sent)).toContain('话题已失效')
  expect(deliver.mock.calls[0]?.[2]).toContain('continue first')
  expect(start).toHaveBeenCalledTimes(13)
  finishes[11]!()
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(2))
  expect(deliver.mock.calls[1]?.[1]).toBe('s2')
})

it('a waiting followup cannot consume a later /new', async () => {
  const { ask, route, finishes, deliver } = setup()
  for (const q of ['a', 'b', 'c', 'd']) {
    await ask(q)
  }
  route.mockResolvedValue('{"destination":"1","delivery":"followup"}')
  const pending = Promise.withResolvers<string>()
  route.mockReturnValueOnce(pending.promise)
  const previous = ask('continue d')
  await vi.waitFor(() => expect(route.mock.results.at(-1)?.value).toBe(pending.promise))
  const reset = ask('/new')
  pending.resolve('{"destination":"1","delivery":"followup"}')
  await Promise.all([previous, reset])
  finishes[0]!()
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(1))
  route.mockClear()
  await ask('fresh')
  expect(route).not.toHaveBeenCalled()
})

it('requeues the fifth question in the new mode when a slot opens', async () => {
  const { ask, folder, start, finishes } = setup()
  for (const q of ['a', 'b', 'c', 'd', 'fifth']) {
    await ask(q)
  }
  writeWelinkGroupParallel('bot-1', false, folder)
  finishes[0]!()
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(5))
  expect(start).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ text: expect.stringContaining('fifth') })
  )
})

it('only consumes background present when a waiting followup arrived', async () => {
  for (const delivery of ['inject', 'steer']) {
    const { ask, route, finishes, deliver, deps } = setup()
    const stop = vi.spyOn(deps, 'stopTurn')
    for (const q of ['a', 'b', 'c', 'd']) {
      await ask(q)
    }
    route.mockResolvedValueOnce('{"destination":"4","delivery":"followup"}')
    await ask('continue a')
    route.mockResolvedValueOnce(JSON.stringify({ destination: '3', delivery }))
    await ask('update b')
    await ask('/cancel')
    expect(stop.mock.calls).toEqual([['s2']])
    finishes[2]!()
    await vi.waitFor(() =>
      expect(deliver.mock.calls.filter((call) => call[1] === 's1')).toHaveLength(1)
    )
    await ask('/cancel')
    expect(stop.mock.calls).toEqual([['s2'], ['s2']])
  }
  const { ask, route, finishes, deliver, restart } = setup()
  await ask('d')
  route.mockResolvedValueOnce('{"destination":"1","delivery":"inject"}')
  await ask('early')
  expect(deliver).not.toHaveBeenCalled()
  restart()
  route.mockResolvedValueOnce('{"destination":"1","delivery":"followup"}')
  await ask('resume')
  expect(deliver.mock.calls[0]?.[2]).toContain('early')
  deliver.mockClear()
  route.mockResolvedValueOnce('{"destination":"1","delivery":"inject"}')
  await ask('early')
  for (const q of ['a', 'b', 'c']) {
    await ask(q)
  }
  route.mockResolvedValueOnce('{"destination":"4","delivery":"followup"}')
  await ask('continue d')
  route.mockResolvedValueOnce('{"destination":"4","delivery":"steer"}')
  await ask('correct d')
  expect(deliver.mock.calls[0]?.[3]?.steer).toBe(true)
  expect(deliver.mock.calls[0]?.[2]).not.toContain('early')
  route.mockResolvedValueOnce('{"destination":"1","delivery":"inject"}')
  await ask('late')
  finishes[2]!()
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(2))
  expect(deliver.mock.calls[1]?.[2].match(/early/g)).toHaveLength(1)
  expect(deliver.mock.calls[1]?.[2]).not.toContain('late')
  expect(deliver.mock.calls[1]?.[3]?.steer).toBeFalsy()
  route.mockResolvedValueOnce('{"destination":"1","delivery":"followup"}')
  await ask('continue again')
  finishes[3]!()
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(3))
  expect(deliver.mock.calls[2]?.[2]).toContain('late')
  expect(deliver.mock.calls[2]?.[2]).not.toContain('early')
})

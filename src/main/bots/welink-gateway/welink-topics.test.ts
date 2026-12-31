import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { WelinkBotDriver } from './welink-bot-driver'
import { chatInvoke, createDriverDeps, SEND } from './welink-bot-driver.test-support'
import { writeWelinkGroupParallel } from './welink-group-mode'
function setup() {
  const folder = mkdtempSync(join(tmpdir(), 'smart-'))
  writeWelinkGroupParallel('bot-1', 'smart', folder)
  const sent: unknown[] = []
  const deps = createDriverDeps(folder, sent, [])
  const route = vi.fn(async () => JSON.stringify({ destination: 'NEW', delivery: 'followup' }))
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
  clean = () => {
    driver.dispose()
    rmSync(folder, { recursive: true, force: true })
  }
  return { deps, ask, route, start, deliver, folder, sent, restart, finishes }
}
let clean: () => void
afterEach(() => clean())
it('opens two live topics for one sender and lets a peer steer only the selected one', async () => {
  const { ask, route, start, deliver } = setup()
  await Promise.all([ask('预算'), ask('排期')])
  expect(start).toHaveBeenCalledTimes(2)
  route.mockResolvedValueOnce('{"destination":"2","delivery":"steer"}')
  await ask('预算按美元', 'bob')
  expect(deliver.mock.calls[0]?.[1]).toBe('s1')
  expect(deliver.mock.calls[0]?.[3]?.steer).toBe(true)
})
it('buffers background once, queues a dependent question and honors reset', async () => {
  const { ask, route, start, deliver, restart } = setup()
  await ask('预算')
  route.mockResolvedValueOnce('{"destination":"1","delivery":"inject"}')
  await ask('仅供参考汇率7')
  expect(deliver).not.toHaveBeenCalled()
  restart()
  route.mockResolvedValue('{"destination":"1","delivery":"followup"}')
  await ask('折合人民币多少')
  expect(deliver.mock.calls[0]?.[2]).toContain('汇率7')
  expect(deliver.mock.calls[0]?.[3]?.steer).toBeFalsy()
  await ask('/new')
  await ask('重新算')
  expect(start).toHaveBeenCalledTimes(2)
})
it('rejects reused keys across groups and never falls back to sender on invalid output', async () => {
  const { ask, route, start, deliver } = setup()
  await ask('预算')
  await ask('外群消息', 'alice', 'two')
  expect(route).not.toHaveBeenCalled()
  route.mockResolvedValueOnce('{"destination":"s1","delivery":"steer"}')
  await ask('未知目标')
  expect(start).toHaveBeenCalledTimes(1)
  expect(deliver).not.toHaveBeenCalled()
})

it('routes corrections even while another question waits for capacity', async () => {
  const { ask, route, start, deliver } = setup()
  for (const question of ['one', 'two', 'three', 'four', 'five']) {
    await ask(question)
  }
  expect(start).toHaveBeenCalledTimes(4)
  route.mockResolvedValueOnce('{"destination":"4","delivery":"steer"}')
  await ask('correct the first')
  expect(deliver.mock.calls[0]?.[1]).toBe('s1')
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

it('targets cancellation at the topic that just received background', async () => {
  const { ask, route, deps } = setup()
  const stop = vi.spyOn(deps, 'stopTurn')
  await ask('a')
  await ask('b')
  route.mockResolvedValueOnce('{"destination":"2","delivery":"inject"}')
  await ask('background for a')
  await ask('/cancel')
  expect(stop).toHaveBeenCalledWith('s1')
})

it('only consumes background present when a waiting followup arrived', async () => {
  const { ask, route, finishes, deliver } = setup()
  for (const q of ['a', 'b', 'c', 'd']) {
    await ask(q)
  }
  route.mockResolvedValue('{"destination":"1","delivery":"followup"}')
  route.mockResolvedValueOnce('{"destination":"1","delivery":"inject"}')
  await ask('early')
  await ask('continue d')
  route.mockResolvedValueOnce('{"destination":"1","delivery":"inject"}')
  await ask('late')
  finishes[0]!()
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(1))
  expect(deliver.mock.calls[0]?.[2]).toContain('early')
  expect(deliver.mock.calls[0]?.[2]).not.toContain('late')
  await ask('continue again')
  finishes[1]!()
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(2))
  expect(deliver.mock.calls[1]?.[2]).toContain('late')
  expect(deliver.mock.calls[1]?.[2]).not.toContain('early')
})

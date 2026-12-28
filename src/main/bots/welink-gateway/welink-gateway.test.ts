import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { _resetSecretStoreForTests } from '../../../shared/secure-storage/secret-store'
import { welinkBindingFromProject } from '../../../shared/workbench/welink-project-bot'
import type { BotRunSend, BotTurnEnd } from '../bot-run-turn-watch'
import { installFakeSealingStore } from '../tool-relay/bot-tool-relay.test-fixtures'
import { BOT_TURN_CONCURRENCY, WelinkBotDriver } from './welink-bot-driver'
import { WelinkConversationStore } from './welink-conversation-map'
import {
  deleteWelinkCredentials,
  readWelinkCredentials,
  saveWelinkCredentials
} from './welink-credentials'
import { writeWelinkGroupParallel } from './welink-group-mode'
import type { WelinkToolEvent } from './welink-protocol'
import { buildAuthSubprotocol, buildReplyFrames } from './welink-protocol'

const dirs: string[] = []
const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  _resetSecretStoreForTests()
  for (const dir of dirs.splice(0)) {
    removeTreeSync(dir)
  }
})

/** A v1 file: one session for the whole group, written before senders had their own. */
function writeV1Map(folder: string): void {
  writeFileSync(
    join(folder, 'bot-1.conversations.json'),
    JSON.stringify({
      version: 1,
      conversations: {
        ses_old: {
          toolSessionId: 'ses_old',
          welinkSessionId: 'wl_old',
          groupId: '9001',
          orcaSessionId: 'orca-shared',
          createdAt: 1,
          lastUsedAt: 1
        }
      }
    })
  )
}

describe('WelinkConversationStore', () => {
  it('reads the same conversation back from disk after a restart', () => {
    const folder = tempDir('welink-conv-')
    const store = new WelinkConversationStore('bot-1', folder)
    writeWelinkGroupParallel('bot-1', true, folder)
    const mode = store.mode()
    store.put({
      toolSessionId: 'ses_a',
      welinkSessionId: 'wl_a',
      groupId: '9001',
      parallel: true,
      modeEpoch: mode.epoch,
      serialSessionId: null,
      senderSessions: {},
      createdAt: 1,
      lastUsedAt: 1
    })
    store.setOrcaSession('ses_a', 'zhang', mode, 'orca-session-9')

    // A restart is a fresh instance over the same folder; the mapping and its session must survive.
    const reloaded = new WelinkConversationStore('bot-1', folder)
    expect(reloaded.get('ses_a')).toMatchObject({ welinkSessionId: 'wl_a', groupId: '9001' })
    expect(reloaded.sessionFor('ses_a', 'zhang', reloaded.mode())).toBe('orca-session-9')
    expect(reloaded.get('ses_missing')).toBeNull()
  })

  it('drops only the Orca session of the sender who typed /new', () => {
    const folder = tempDir('welink-conv-')
    const store = new WelinkConversationStore('bot-1', folder)
    writeWelinkGroupParallel('bot-1', true, folder)
    const mode = store.mode()
    store.put({
      toolSessionId: 'ses_b',
      welinkSessionId: 'wl_b',
      groupId: '9001',
      parallel: true,
      modeEpoch: mode.epoch,
      serialSessionId: null,
      senderSessions: {},
      createdAt: 1,
      lastUsedAt: 1
    })
    store.setOrcaSession('ses_b', 'zhang', mode, 'orca-1')
    store.setOrcaSession('ses_b', 'li', mode, 'orca-2')
    store.resetOrcaSession('ses_b', 'zhang', mode)

    const reloaded = new WelinkConversationStore('bot-1', folder)
    expect(reloaded.sessionFor('ses_b', 'zhang', mode)).toBeNull()
    expect(reloaded.sessionFor('ses_b', 'li', mode)).toBe('orca-2')
  })

  it('keeps one bot’s conversations out of another bot’s file', () => {
    const folder = tempDir('welink-conv-')
    new WelinkConversationStore('bot-1', folder).put({
      toolSessionId: 'ses_x',
      welinkSessionId: 'wl_x',
      groupId: null,
      parallel: false,
      modeEpoch: 0,
      serialSessionId: null,
      senderSessions: {},
      createdAt: 1,
      lastUsedAt: 1
    })
    expect(new WelinkConversationStore('bot-2', folder).get('ses_x')).toBeNull()
  })
})

/** The driver over fakes: what it sent, what the group saw, and each turn's end on demand. */
function driverHarness(folder: string, toolSessionId = 'ses_g') {
  const store = new WelinkConversationStore('bot-1', folder)
  const replies: string[] = []
  const completions: unknown[] = []
  const sends: { sessionId: string; text: string; title?: string }[] = []
  const ends: ((end: BotTurnEnd) => void)[] = []
  const running = new Set<string>()
  const bot: Bot = {
    id: 'bot-1',
    name: '助手',
    hostId: 'local',
    folder: 'assistant',
    folderWorkspaceId: 'fw-1',
    agent: 'codex',
    avatar: null,
    paused: false,
    permissionMode: 'ask',
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    chatSessionId: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1
  }
  /** Holds new-session sends until the test opens the gate, to put a switch inside a wait. */
  let sendGate: Promise<void> = Promise.resolve()
  const holdSends = (): (() => void) => {
    let release = (): void => {}
    sendGate = new Promise((resolve) => {
      release = resolve
    })
    return release
  }

  const sent = (sessionId: string, text: string, title?: string): BotRunSend => {
    const index = sends.length
    sends.push({ sessionId, text, title })
    running.add(sessionId)
    return { sessionId, clientMessageId: `m${index}`, fingerprint: `f${index}` }
  }

  const commands: unknown[] = []
  const models: string[] = []
  const host = {
    readOptions: async () => ({
      current: { model: models.at(-1) ?? 'alpha' },
      models: ['alpha', 'beta'].map((id) => ({
        id,
        label: `${id} label`,
        efforts: [],
        isDefault: false
      }))
    }),
    mutations: {
      setOption: async (_: unknown, { value }: { value: string }) => {
        models.push(value)
        return { ok: true }
      }
    },
    deps: {
      store: {
        getConversation: () => ({
          provider: 'codex',
          currentFence: 7
        })
      },
      agents: { capabilities: () => ({ compact: true, compactInstructions: false }) }
    },
    conversationCommand: async (_caller: unknown, request: unknown) => {
      commands.push(request)
      await sendGate
      return {
        ok: true,
        value: {
          state: 'completed',
          replacementSessionId: toolSessionId === 'ses_dm' ? undefined : 'next'
        }
      }
    }
  }
  const driver = new WelinkBotDriver({
    resolveNames: async (ids) => new Map(ids.map((id) => [id, id])),
    getBot: () => bot,
    connection: {
      send: (message) => {
        const event = (message as WelinkToolEvent).event
        if (!event) {
          completions.push(message)
          return true
        }
        if (event.type === 'text.done') {
          replies.push(String(event.properties.content))
        }
        const part = (message as WelinkToolEvent).event.properties.part as
          | { type?: string; text?: string }
          | undefined
        if (part?.type === 'text' && part.text) {
          replies.push(part.text)
        }
        return true
      },
      currentStatus: { state: 'open' }
    },
    conversations: store,
    sessions: {
      startConversation: async (_bot, input) => {
        await sendGate
        return sent(`orca-${sends.length + 1}`, input.text, input.title)
      },
      sendToSession: async (_bot, sessionId, text) => sent(sessionId, text)
    },
    watchTurns: async () => ({
      next: (send) =>
        new Promise<BotTurnEnd>((resolve) => {
          ends[Number(send.clientMessageId.slice(1))] = resolve
        }),
      dispose: () => {}
    }),
    sessionHost: () =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This isolated driver uses only the conversation lookup, capabilities, options and command stubs above.
      host as unknown as NonNullable<
        ReturnType<ConstructorParameters<typeof WelinkBotDriver>[0]['sessionHost']>
      >,
    stopTurn: async () => true,
    turnRunning: (sessionId) => running.has(sessionId)
  })

  const chat = (sender: string, text: string, groupId: string | null = '9001'): Promise<void> =>
    driver.handleInvoke({
      action: 'chat',
      traceId: text,
      payload: {
        toolSessionId,
        ...(groupId ? { imGroupId: groupId } : {}),
        sendUserAccount: sender,
        text
      }
    })

  /** What the settings page writes: the same function the IPC handler calls, on this bot's folder. */
  const setMode = (parallel: boolean): void => writeWelinkGroupParallel('bot-1', parallel, folder)

  /** Lets the fire-and-forget turn watches start before the test reads what they did. */
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

  const finish = (index: number, message: string): void => {
    running.delete(sends[index].sessionId)
    ends[index]?.({ outcome: 'success', message })
  }

  return {
    store,
    commands,
    models,
    replies,
    completions,
    sends,
    chat,
    settle,
    finish,
    setMode,
    holdSends
  }
}

it('selects a listed model through the native chat command and reports shared scope', async () => {
  const h = driverHarness(tempDir('welink-model-'))
  await h.chat('li', 'hello')
  await h.settle()
  await h.chat('li', '/model beta')
  expect(h.replies.at(-1)).toContain('/cancel')
  h.finish(0, 'ok')
  await h.settle()
  await h.chat('li', '@助手 /model')
  expect(h.replies.at(-1)).toContain('beta label')
  await h.chat('li', '/model invalid')
  expect(h.models).toEqual([])
  await h.chat('li', '/model BETA label')
  expect(h.models).toEqual(['beta'])
  await h.chat('wu', '/status')
  expect(h.replies.at(-1)).toContain('全群共享')
  expect(h.replies.at(-1)).toContain('beta')
  expect(h.sends).toHaveLength(1)
  const dm = driverHarness(tempDir('welink-model-dm-'), 'ses_dm')
  await dm.chat('li', '/model', null)
  expect(dm.replies.at(-1)).toContain('尚无会话')
  await dm.chat('li', 'hello', null)
  await dm.settle()
  dm.finish(0, 'ok')
  await dm.settle()
  await dm.chat('li', '/model beta', null)
  expect(dm.models).toEqual(['beta'])
  await dm.chat('li', '/status', null)
  expect(dm.replies.at(-1)).toContain('私聊')
})

it('dispatches native context commands for the group sender and direct chat', async () => {
  const h = driverHarness(tempDir('welink-driver-'))
  h.setMode(true)
  await h.chat('li', 'hello')
  await h.chat('wu', 'hello')
  await h.settle()
  await h.chat('li', '@dig_assistant /clear', '9001#dig_assistant')
  expect(h.replies.at(-1)).toContain('/cancel')
  h.finish(0, 'ok')
  h.finish(1, 'ok')
  await h.settle()
  const release = h.holdSends()
  const clearing = h.chat('li', '@助手\u200b /CLEAR')
  await h.settle()
  const following = h.chat('li', 'again')
  await h.settle()
  expect(h.sends).toHaveLength(2)
  release()
  await Promise.all([clearing, following])
  expect(h.commands).toMatchObject([
    { command: 'clear', envelope: { sessionId: 'orca-1', expectedRuntimeFence: 7 } }
  ])
  await h.chat('wu', 'again')
  await h.settle()
  expect(h.sends.slice(2).map((s) => s.sessionId)).toEqual(['next', 'orca-2'])
  h.finish(2, 'ok')
  h.finish(3, 'ok')
  const dm = driverHarness(tempDir('welink-driver-'), 'ses_dm')
  await dm.chat('li', 'hello', null)
  await dm.settle()
  dm.finish(0, 'ok')
  await dm.settle()
  await dm.chat('li', '/help', null)
  expect(dm.replies.at(-1)).toContain('/compact')
  await dm.chat('li', '/compact extra', null)
  expect(dm.commands).toHaveLength(0)
  await dm.chat('li', '/compact', null)
  expect(dm.replies.at(-1)).toContain('已提交')
  await dm.chat('li', '/clear', null)
  await dm.chat('li', '/compact', null)
  expect(dm.commands).toMatchObject([
    { command: 'compact' },
    { command: 'clear' },
    { command: 'compact', envelope: { sessionId: 'orca-1' } }
  ])
  expect(dm.sends).toHaveLength(1)
})

describe('WelinkBotDriver group mode', () => {
  it('leaves a bot that never touched the switch on one shared session, replies unnamed', async () => {
    const folder = tempDir('welink-driver-')
    writeV1Map(folder)
    const h = driverHarness(folder, 'ses_old')
    expect(h.store.mode().parallel).toBe(false)

    await h.chat('zhang', '甲的问题')
    await h.settle()
    // The session the group already had keeps taking its messages: upgrading alone changes nothing.
    expect(h.sends[0]).toMatchObject({ sessionId: 'orca-shared' })
    expect(h.sends[0].title).toBeUndefined()
    h.finish(0, '答甲')
    await h.settle()
    expect(h.replies).toEqual(['答甲'])

    // Another sender joins that same conversation, as the group always did.
    await h.chat('li', '乙的问题')
    await h.settle()
    expect(h.sends[1]).toMatchObject({ sessionId: 'orca-shared' })
    h.finish(1, '答乙')
    await h.settle()
    expect(h.replies).toEqual(['答甲', '答乙'])

    // Serial commands keep the conversation-wide scope in status and help.
    await h.chat('li', '/status')
    expect(h.replies[2]).toBe('网关已连接\n群聊 · 全群共享 · 当前模型：alpha\n会话空闲')
    await h.chat('zhang', '/help')
    expect(h.replies[3]).toContain('/new 开始新会话')
    expect(h.replies[3]).not.toContain('只影响你自己')
    await h.chat('li', '/new')
    expect(h.replies[4]).toBe('好的，下一条消息将开始一个新会话。')
    // /new in serial mode resets the one session everyone shares, not just the sender who typed it.
    await h.chat('zhang', '丙的问题')
    await h.settle()
    expect(h.sends[2]).toMatchObject({ sessionId: 'orca-3', title: 'WeLink 群 9001' })
    h.finish(2, '答丙')
    await h.settle()
    expect(h.replies[5]).toBe('答丙')
  })

  it('starts everyone over when the mode is switched, in either direction', async () => {
    const folder = tempDir('welink-driver-')
    const h = driverHarness(folder)
    await h.chat('zhang', '串行第一问')
    await h.settle()
    h.finish(0, '答一')
    await h.settle()

    h.setMode(true)
    await h.chat('zhang', '并行第一问')
    await h.settle()
    // Not the serial session: after a switch nobody carries any context over.
    expect(h.sends[1]).toMatchObject({ sessionId: 'orca-2', title: 'WeLink 群 9001 · zhang' })
    // The serial session is gone from the mapping, not merely unread while parallel.
    expect(h.store.get('ses_g')?.serialSessionId).toBeNull()
    const parallelMode = h.store.mode()
    h.finish(1, '答二')
    await h.settle()

    h.setMode(false)
    await h.chat('li', '切回串行')
    await h.settle()
    expect(h.sends[2]).toMatchObject({ sessionId: 'orca-3', title: 'WeLink 群 9001' })
    expect(h.store.get('ses_g')?.senderSessions).toEqual({})
    h.finish(2, '答三')
    await h.settle()
    expect(h.replies).toEqual(['答一', '@zhang 答二', '答三'])

    // A restart reads the same mode back, and neither mode hands over the other's sessions.
    const reloaded = new WelinkConversationStore('bot-1', folder)
    const serialMode = reloaded.mode()
    expect(serialMode.parallel).toBe(false)
    expect(reloaded.sessionFor('ses_g', 'li', serialMode)).toBe('orca-3')
    expect(reloaded.sessionFor('ses_g', 'zhang', parallelMode)).toBeNull()

    // Flipped there and back with no message in between: still everyone starts over, because the
    // switch count moved even though the mode ended where it began.
    h.setMode(true)
    h.setMode(false)
    await h.chat('li', '来回切之后')
    await h.settle()
    expect(h.sends[3]).toMatchObject({ sessionId: 'orca-4', title: 'WeLink 群 9001' })
    h.finish(3, '答四')
    await h.settle()

    // Writing the mode it already holds is not a switch: a second panel still showing the old value
    // must not start everyone over again.
    h.setMode(false)
    await h.chat('li', '同值写入之后')
    await h.settle()
    expect(h.sends[4]).toMatchObject({ sessionId: 'orca-4' })
    h.finish(4, '答五')
    await h.settle()

    // A switch made while a message waits is applied once, by the message that waits: the turn
    // already running in the old mode must not clear the sessions the new one just opened.
    const late = driverHarness(tempDir('welink-driver-'))
    const releaseOld = late.holdSends()
    const first = late.chat('zhang', '切换前的问题')
    await late.settle()
    const waiting = late.chat('li', '等待中的问题')
    await late.settle()
    expect(late.sends).toHaveLength(0)
    late.setMode(true)
    const releaseNew = late.holdSends()
    const fresh = late.chat('li', '切换后先处理的问题')
    await late.settle()
    releaseOld()
    await first
    await late.settle()
    expect(late.sends).toHaveLength(1)
    releaseNew()
    await Promise.all([fresh, waiting])
    await late.settle()
    // The waiting question joins li's new lane and continues the new session after its first send.
    expect(late.sends.map(({ sessionId, title }) => ({ sessionId, title }))).toEqual([
      { sessionId: 'orca-1', title: 'WeLink 群 9001' },
      { sessionId: 'orca-2', title: 'WeLink 群 9001 · li' },
      { sessionId: 'orca-2', title: undefined }
    ])
    late.finish(0, '答切换前')
    await late.settle()
    expect(late.store.sessionFor('ses_g', 'li', late.store.mode())).toBe('orca-2')
    late.finish(1, '答等待中')
    late.finish(2, '答排队')
    await late.settle()
    expect(late.replies.slice(-3)).toEqual(['答切换前', '@li 答等待中', '@li 答排队'])

    const switched = driverHarness(tempDir('welink-driver-'))
    switched.setMode(true)
    const finishOldSend = switched.holdSends()
    const oldTurn = switched.chat('zhang', '旧并行会话')
    await switched.settle()
    // Status applies the new mode without waiting for the old session creation.
    switched.setMode(false)
    await switched.chat('li', '/status')
    switched.setMode(true)
    await switched.chat('li', '/status')
    finishOldSend()
    await oldTurn
    await switched.settle()
    switched.finish(0, '旧模式照常回帖')
    await switched.settle()
    expect(switched.replies.at(-1)).toBe('@zhang 旧模式照常回帖')

    await switched.chat('zhang', '切换后的第一问')
    await switched.settle()
    expect(switched.sends[1]).toMatchObject({
      sessionId: 'orca-2',
      title: 'WeLink 群 9001 · zhang'
    })
    switched.finish(1, '新会话的回答')
    await switched.settle()
  })

  it('runs two senders at once, each in their own session, and names each reply', async () => {
    const h = driverHarness(tempDir('welink-driver-'))
    h.setMode(true)
    const both = [h.chat('zhang', '甲的问题'), h.chat('li', '乙的问题')]
    await h.settle()

    // Two sessions, not one shared: neither question rides in the other sender's context.
    expect(h.sends.map((send) => send.sessionId)).toEqual(['orca-1', 'orca-2'])
    expect(h.sends[0].text).toContain('甲的问题')
    expect(h.sends[0].text).not.toContain('乙的问题')
    expect(h.sends[1].text).toContain('乙的问题')
    expect(h.sends[1].text).not.toContain('甲的问题')
    expect(h.sends.map((send) => send.title)).toEqual([
      'WeLink 群 9001 · zhang',
      'WeLink 群 9001 · li'
    ])

    // The second sender's turn ends first: its reply goes out without waiting for the first.
    h.finish(1, '答乙')
    await h.settle()
    expect(h.replies).toEqual(['@li 答乙'])

    h.finish(0, '答甲')
    await h.settle()
    expect(h.replies).toEqual(['@li 答乙', '@zhang 答甲'])
    await Promise.all(both)

    // The next message continues in that sender's own session, still without the other's words.
    await h.chat('zhang', '甲的第二问')
    await h.settle()
    expect(h.sends[2]).toMatchObject({ sessionId: 'orca-1' })
    expect(h.sends[2].text).not.toContain('乙的问题')
    h.finish(2, '答甲二')
    await h.settle()

    // A direct chat has one human even in parallel mode, so its reply carries no @.
    const direct = driverHarness(tempDir('welink-driver-'), 'ses_d')
    direct.setMode(true)
    await direct.chat('zhang', '私聊问题', null)
    await direct.settle()
    expect(direct.sends[0].title).toBe('WeLink 私聊 · zhang')
    direct.finish(0, '答私聊')
    await direct.settle()
    expect(direct.replies).toEqual(['答私聊'])

    // /new typed while that sender's first session is still being created still starts the next
    // message over: the reset is not undone by the session that was already on its way.
    const reset = driverHarness(tempDir('welink-driver-'), 'ses_n')
    reset.setMode(true)
    const releaseReset = reset.holdSends()
    const starting = reset.chat('wang', '第一问')
    await reset.settle()
    await reset.chat('wang', '/new')
    expect(reset.replies).toEqual(['@wang 好的，下一条消息将开始一个新会话。'])
    releaseReset()
    await starting
    await reset.settle()
    reset.finish(0, '答第一问')
    await reset.settle()
    await reset.chat('wang', '第二问')
    await reset.settle()
    expect(reset.sends[1]).toMatchObject({ sessionId: 'orca-2', title: 'WeLink 群 9001 · wang' })
    reset.finish(1, '答第二问')
    await reset.settle()
  })

  it('queues the sender beyond the cap, and still reaches their commands meanwhile', async () => {
    const h = driverHarness(tempDir('welink-driver-'))
    h.setMode(true)
    const senders = ['a', 'b', 'c', 'd', 'e']
    const all = senders.map((sender) => h.chat(sender, `问题 ${sender}`))
    await h.settle()

    expect(h.sends).toHaveLength(BOT_TURN_CONCURRENCY)
    expect(h.replies).toEqual([`@e 已排队：前面还有 ${BOT_TURN_CONCURRENCY} 个请求。`])

    expect(h.completions).toMatchObject([
      { businessPushType: 'active_push', traceId: expect.not.stringMatching(/^问题 e$/) }
    ])
    // e's question is waiting for a slot; their own command must not wait behind it.
    await h.chat('e', '/status')
    expect(h.replies[1]).toContain('群聊并行')
    expect(h.replies[1]).toContain('排队 1 个')
    expect(h.sends).toHaveLength(BOT_TURN_CONCURRENCY)

    // The cancel that frees a slot is reachable too, from the sender whose turn holds one.
    await h.chat('a', '/cancel')
    expect(h.replies).toContain('@a 已请求中止在途任务。')

    // a's own turn is running and the gate is full: one message, one waiting notice, not two.
    const heard = h.replies.length
    const again = h.chat('a', '再问 a')
    await h.settle()
    expect(h.replies.slice(heard)).toEqual([
      `@a 已排队：前面还有 ${BOT_TURN_CONCURRENCY + 1} 个请求。`
    ])

    // A slot frees: the waiting request goes, it was not dropped.
    h.finish(0, '答 a')
    await h.settle()
    expect(h.sends).toHaveLength(BOT_TURN_CONCURRENCY + 1)
    expect(h.sends[BOT_TURN_CONCURRENCY].text).toContain('问题 e')

    // Every turn left ends, including the ones admitted only once a slot freed.
    for (let index = 1; index < h.sends.length; index++) {
      h.finish(index, `答 ${senders[index] ?? 'a'}`)
      await h.settle()
    }
    expect(h.replies).toContain('@e 答 e')
    expect(
      h.completions.filter(
        (frame) =>
          frame && typeof frame === 'object' && 'traceId' in frame && frame.traceId === '问题 e'
      )
    ).toMatchObject([{ businessPushType: 'q_a' }])
    await Promise.all([...all, again])

    const switched = driverHarness(tempDir('welink-driver-'))
    switched.setMode(true)
    const pending = senders.map((sender) => switched.chat(sender, `切换前 ${sender}`))
    await switched.settle()
    expect(switched.sends).toHaveLength(BOT_TURN_CONCURRENCY)
    expect(switched.replies).toHaveLength(1)

    switched.setMode(false)
    await switched.chat('a', '串行首问')
    await switched.settle()
    const serial = switched.sends[BOT_TURN_CONCURRENCY]
    expect(serial).toMatchObject({ title: 'WeLink 群 9001' })

    switched.finish(0, '旧并行回复')
    await switched.settle()
    expect(switched.sends[BOT_TURN_CONCURRENCY + 1]).toMatchObject({
      sessionId: serial.sessionId,
      text: expect.stringContaining('切换前 e')
    })
    expect(switched.replies.slice(1)).toEqual(['@a 旧并行回复'])

    for (let index = 1; index < switched.sends.length; index++) {
      switched.finish(index, index === BOT_TURN_CONCURRENCY + 1 ? '串行回复' : '已答')
      await switched.settle()
    }
    expect(switched.replies.at(-1)).toBe('串行回复')
    await Promise.all(pending)
  })

  it('answers the turn and frees its slot even when the mapping cannot be written', async () => {
    const folder = tempDir('welink-driver-')
    const h = driverHarness(folder)
    h.setMode(true)
    // Every write of the map fails, not just one method: the turn already ran, so letting the write
    // throw would drop the message or wedge the gate shut for every other sender until a restart.
    mkdirSync(join(folder, 'bot-1.conversations.json.tmp'))
    const first = ['a', 'b', 'c', 'd'].map((sender) => h.chat(sender, `问 ${sender}`))
    await h.settle()
    expect(h.sends).toHaveLength(BOT_TURN_CONCURRENCY)
    for (const index of [0, 1, 2, 3]) {
      h.finish(index, `答 ${index}`)
    }
    await h.settle()
    await Promise.all(first)
    expect(h.replies).toContain('@a 答 0')

    const later = h.chat('e', '问 e')
    await h.settle()
    expect(h.sends).toHaveLength(BOT_TURN_CONCURRENCY + 1)
    h.finish(BOT_TURN_CONCURRENCY, '答 e')
    await h.settle()
    await later
    expect(h.replies).toContain('@e 答 e')
  })
})

describe('welink credentials', () => {
  beforeEach(() => installFakeSealingStore())

  it('round-trips the AK/SK and binds them to the bot id', () => {
    const folder = tempDir('welink-cred-')
    saveWelinkCredentials('bot-1', { ak: 'AK123', sk: 'SK456' }, folder)
    expect(readWelinkCredentials('bot-1', folder)).toEqual({ ak: 'AK123', sk: 'SK456' })
    // The envelope is sealed for bot-1; another bot reading the same folder gets nothing.
    expect(readWelinkCredentials('bot-2', folder)).toBeNull()
  })

  it('reads nothing once cleared', () => {
    const folder = tempDir('welink-cred-')
    saveWelinkCredentials('bot-1', { ak: 'AK', sk: 'SK' }, folder)
    deleteWelinkCredentials('bot-1', folder)
    expect(readWelinkCredentials('bot-1', folder)).toBeNull()
  })
})

describe('welinkBindingFromProject', () => {
  it('derives the repo identity a project proves, keeping the path as the remote spells it', () => {
    // CodeHub needs the host and full path. Keep the path as written in the URL rather
    // than the canonical key's folded one, since that is what codehub-cli addresses.
    expect(
      welinkBindingFromProject({
        displayName: 'bridge',
        path: 'D:/welink_send/09/bridge',
        canonicalKey: 'szv-open.codehub.huawei.com/innersource/ai-coding_g/bridge',
        remoteUrl: 'https://szv-open.codehub.huawei.com/innersource/AI-Coding_G/bridge.git'
      })
    ).toEqual({
      name: 'bridge',
      path: 'D:/welink_send/09/bridge',
      codehubDomain: 'szv-open.codehub.huawei.com',
      codehubRepo: 'innersource/AI-Coding_G/bridge'
    })
    // GitHub: owner/repo, no CodeHub fields.
    expect(
      welinkBindingFromProject({
        displayName: 'app',
        path: '/tmp/app',
        canonicalKey: 'github.com/owner/app',
        remoteUrl: 'git@github.com:owner/app.git'
      })
    ).toEqual({ name: 'app', path: '/tmp/app', githubRepo: 'owner/app' })
    for (const host of ['gitlab.com', 'git.intranet.example']) {
      expect(
        welinkBindingFromProject({
          displayName: 'lib',
          path: '/tmp/lib',
          canonicalKey: `${host}/group/lib`,
          remoteUrl: `https://${host}/group/lib.git`
        })
      ).toEqual({ name: 'lib', path: '/tmp/lib' })
    }
    // No proven remote: name and path only, and the skills ask in their reply for the rest.
    expect(welinkBindingFromProject({ displayName: 'x', path: '/tmp/x' })).toEqual({
      name: 'x',
      path: '/tmp/x'
    })
    // A URL whose host disagrees with the canonical key is not evidence about that host's path.
    expect(
      welinkBindingFromProject({
        displayName: 'y',
        path: '/tmp/y',
        canonicalKey: 'codehub.example.com/group/y',
        remoteUrl: 'https://other.example.com/Group/Y.git'
      })
    ).toEqual({
      name: 'y',
      path: '/tmp/y',
      codehubDomain: 'codehub.example.com',
      codehubRepo: 'group/y'
    })
  })
})

describe('welink protocol', () => {
  it('builds no auth subprotocol without a full AK/SK pair', () => {
    expect(buildAuthSubprotocol('', 'sk')).toBeNull()
    expect(buildAuthSubprotocol('ak', '')).toBeNull()
    expect(buildAuthSubprotocol('ak', 'sk')).toMatch(/^auth\.[A-Za-z0-9_-]+$/)
  })

  it('posts the whole reply text in the final text part', () => {
    const frames = buildReplyFrames('ses_a', '你好 world').filter(
      (frame) => frame.type === 'tool_event'
    )
    const textPart = frames
      .map((frame) => frame.event.properties.part as { type?: string; text?: string } | undefined)
      .findLast((part) => part?.type === 'text' && Boolean(part.text))
    expect(textPart?.text).toBe('你好 world')
    // The reply opens a message and closes the turn idle, as the gateway protocol requires.
    expect(frames[0]?.event.type).toBe('message.updated')
    expect(frames.at(-1)?.event.type).toBe('session.idle')
  })
})

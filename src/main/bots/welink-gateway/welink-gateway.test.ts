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
    store.put({
      toolSessionId: 'ses_a',
      welinkSessionId: 'wl_a',
      groupId: '9001',
      parallel: true,
      serialSessionId: null,
      senderSessions: {},
      createdAt: 1,
      lastUsedAt: 1
    })
    store.setOrcaSession('ses_a', 'zhang', true, 'orca-session-9')

    // A restart is a fresh instance over the same folder; the mapping and its session must survive.
    const reloaded = new WelinkConversationStore('bot-1', folder)
    expect(reloaded.get('ses_a')).toMatchObject({ welinkSessionId: 'wl_a', groupId: '9001' })
    expect(reloaded.sessionFor('ses_a', 'zhang', true)).toBe('orca-session-9')
    expect(reloaded.get('ses_missing')).toBeNull()
  })

  it('drops only the Orca session of the sender who typed /new', () => {
    const folder = tempDir('welink-conv-')
    const store = new WelinkConversationStore('bot-1', folder)
    store.put({
      toolSessionId: 'ses_b',
      welinkSessionId: 'wl_b',
      groupId: '9001',
      parallel: true,
      serialSessionId: null,
      senderSessions: {},
      createdAt: 1,
      lastUsedAt: 1
    })
    store.setOrcaSession('ses_b', 'zhang', true, 'orca-1')
    store.setOrcaSession('ses_b', 'li', true, 'orca-2')
    store.resetOrcaSession('ses_b', 'zhang', true)

    const reloaded = new WelinkConversationStore('bot-1', folder)
    expect(reloaded.sessionFor('ses_b', 'zhang', true)).toBeNull()
    expect(reloaded.sessionFor('ses_b', 'li', true)).toBe('orca-2')
  })

  it('keeps one bot’s conversations out of another bot’s file', () => {
    const folder = tempDir('welink-conv-')
    new WelinkConversationStore('bot-1', folder).put({
      toolSessionId: 'ses_x',
      welinkSessionId: 'wl_x',
      groupId: null,
      parallel: false,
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
  const sends: { sessionId: string; text: string; title?: string }[] = []
  const ends: ((end: BotTurnEnd) => void)[] = []
  const running = new Set<string>()
  const bot = { id: 'bot-1', paused: false } as unknown as Bot

  const sent = (sessionId: string, text: string, title?: string): BotRunSend => {
    const index = sends.length
    sends.push({ sessionId, text, title })
    running.add(sessionId)
    return { sessionId, clientMessageId: `m${index}`, fingerprint: `f${index}` }
  }

  const driver = new WelinkBotDriver({
    getBot: () => bot,
    connection: {
      send: (message) => {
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
      startConversation: async (_bot, input) =>
        sent(`orca-${sends.length + 1}`, input.text, input.title),
      sendToSession: async (_bot, sessionId, text) => sent(sessionId, text)
    },
    watchTurns: async () => ({
      next: (send) =>
        new Promise<BotTurnEnd>((resolve) => {
          ends[Number(send.clientMessageId.slice(1))] = resolve
        }),
      dispose: () => {}
    }),
    sessionHost: () => null,
    stopTurn: async () => true,
    turnRunning: (sessionId) => running.has(sessionId)
  })

  const chat = (sender: string, text: string): Promise<void> =>
    driver.handleInvoke({
      action: 'chat',
      payload: { toolSessionId, imGroupId: '9001', sendUserAccount: sender, text }
    })

  /** Lets the fire-and-forget turn watches start before the test reads what they did. */
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

  const finish = (index: number, message: string): void => {
    running.delete(sends[index].sessionId)
    ends[index]?.({ outcome: 'success', message })
  }

  return { store, replies, sends, chat, settle, finish }
}

describe('WelinkBotDriver group mode', () => {
  it('leaves a bot that never touched the switch on one shared session, replies unnamed', async () => {
    const folder = tempDir('welink-driver-')
    writeV1Map(folder)
    const h = driverHarness(folder, 'ses_old')
    expect(h.store.isParallel()).toBe(false)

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
  })

  it('starts everyone over when the mode is switched, in either direction', async () => {
    const folder = tempDir('welink-driver-')
    const h = driverHarness(folder)
    await h.chat('zhang', '串行第一问')
    await h.settle()
    h.finish(0, '答一')
    await h.settle()

    h.store.setParallel(true)
    await h.chat('zhang', '并行第一问')
    await h.settle()
    // Not the serial session: after a switch nobody carries any context over.
    expect(h.sends[1]).toMatchObject({ sessionId: 'orca-2', title: 'WeLink 群 9001 · zhang' })
    h.finish(1, '答二')
    await h.settle()

    h.store.setParallel(false)
    await h.chat('li', '切回串行')
    await h.settle()
    expect(h.sends[2]).toMatchObject({ sessionId: 'orca-3', title: 'WeLink 群 9001' })
    h.finish(2, '答三')
    await h.settle()
    expect(h.replies).toEqual(['答一', '@zhang 答二', '答三'])

    // A restart reads the same mode back, and neither mode hands over the other's sessions.
    const reloaded = new WelinkConversationStore('bot-1', folder)
    expect(reloaded.isParallel()).toBe(false)
    expect(reloaded.sessionFor('ses_g', 'li', false)).toBe('orca-3')
    expect(reloaded.sessionFor('ses_g', 'zhang', true)).toBeNull()
  })

  it('runs two senders at once, each in their own session, and names each reply', async () => {
    const h = driverHarness(tempDir('welink-driver-'))
    h.store.setParallel(true)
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
  })

  it('queues the sender beyond the cap, and still reaches their commands meanwhile', async () => {
    const h = driverHarness(tempDir('welink-driver-'))
    h.store.setParallel(true)
    const senders = ['a', 'b', 'c', 'd', 'e']
    const all = senders.map((sender) => h.chat(sender, `问题 ${sender}`))
    await h.settle()

    expect(h.sends).toHaveLength(BOT_TURN_CONCURRENCY)
    expect(h.replies).toEqual([`@e 已排队：前面还有 ${BOT_TURN_CONCURRENCY} 个请求。`])

    // e's question is waiting for a slot; their own command must not wait behind it.
    await h.chat('e', '/status')
    expect(h.replies[1]).toContain('群聊并行')
    expect(h.replies[1]).toContain('排队 1 个')
    expect(h.sends).toHaveLength(BOT_TURN_CONCURRENCY)

    // The cancel that frees a slot is reachable too, from the sender whose turn holds one.
    await h.chat('a', '/cancel')
    expect(h.replies).toContain('@a 已请求中止在途任务。')

    // A slot frees: the waiting request goes, it was not dropped.
    h.finish(0, '答 a')
    await h.settle()
    expect(h.sends).toHaveLength(BOT_TURN_CONCURRENCY + 1)
    expect(h.sends[BOT_TURN_CONCURRENCY].text).toContain('问题 e')

    for (const index of [1, 2, 3, BOT_TURN_CONCURRENCY]) {
      h.finish(index, `答 ${senders[index]}`)
    }
    await h.settle()
    expect(h.replies).toContain('@e 答 e')
    await Promise.all(all)
  })

  it('answers the turn and frees its slot even when the mapping cannot be written', async () => {
    const folder = tempDir('welink-driver-')
    const h = driverHarness(folder)
    h.store.setParallel(true)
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
    const frames = buildReplyFrames('ses_a', '你好 world')
    const textPart = frames
      .map((frame) => frame.event.properties.part as { type?: string; text?: string } | undefined)
      .findLast((part) => part?.type === 'text' && Boolean(part.text))
    expect(textPart?.text).toBe('你好 world')
    // The reply opens a message and closes the turn idle, as the gateway protocol requires.
    expect(frames[0]?.event.type).toBe('message.updated')
    expect(frames.at(-1)?.event.type).toBe('session.idle')
  })
})

// Issue #1050: WeLink 图片消息的原始文本以 /:um_begin{...}/:um_end 标记开头。命令分支曾把所有
// 以 / 开头的文本送进 routeCommand，图片标记不匹配任何已知命令、落到 default 被吞成「未知命令」，
// 群聊与私聊同分支同时命中（bridge 的同类守卫 MR #48 只修了私聊，因其群聊走命令白名单）。
// 这里看护：图片标记交回会话链路，真命令路由不受影响。
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { WelinkBotDriverDeps } from './welink-bot-driver'
import { WelinkBotDriver } from './welink-bot-driver'
import { WelinkConversationStore } from './welink-conversation-map'
import type { WelinkInvoke } from './welink-gateway-connection'
import { createWelinkPushServer } from './welink-push-server'

const IMAGE_TEXT =
  '/:um_begin{https://clouddrive.example/file123|Img|20480|screenshot.png|tail;EC0DE}/:um_end'

function chatInvoke(text: string, imGroupId?: string): WelinkInvoke {
  return {
    action: 'chat',
    welinkSessionId: 'wl-1',
    payload: {
      toolSessionId: 'tool-1',
      text,
      sendUserAccount: 'user-1',
      ...(imGroupId ? { imGroupId } : {})
    }
  }
}

const SEND = { sessionId: 'orca-1', clientMessageId: 'm-1', fingerprint: 'f-1' }

describe('WelinkBotDriver 命令路由与图片标记', () => {
  let folder: string
  let sent: unknown[]
  let sessionTexts: string[]
  let driver: WelinkBotDriver

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'welink-driver-'))
    sent = []
    sessionTexts = []
    driver = new WelinkBotDriver({
      getBot: () => ({ id: 'bot-1', paused: false }) as unknown as Bot,
      connection: {
        send: (frame: unknown) => sent.push(frame),
        currentStatus: { state: 'open' }
      },
      conversations: new WelinkConversationStore('bot-1', folder),
      sessions: {
        startConversation: async (_bot: unknown, options: { text: string }) => {
          sessionTexts.push(options.text)
          return SEND
        },
        sendToSession: async (_bot: unknown, _id: string, text: string) => {
          sessionTexts.push(text)
          return SEND
        }
      },
      watchTurns: async () => ({
        next: () => new Promise(() => {}),
        dispose: () => {}
      }),
      sessionHost: () => null,
      stopTurn: async () => false,
      turnRunning: () => false
    } as unknown as WelinkBotDriverDeps)
  })

  afterEach(() => {
    driver.dispose()
    removeTreeSync(folder)
  })

  const replies = (): string => sent.map((frame) => JSON.stringify(frame)).join('\n')

  it('升级后旧版已重置的私聊仍阻止误发给另一人', () => {
    const legacy = new WelinkConversationStore('bot-1', folder)
    const reset = {
      toolSessionId: 'tool-a',
      welinkSessionId: 'wl-a',
      groupId: null,
      parallel: false,
      modeEpoch: 0,
      serialSessionId: null,
      senderSessions: {},
      createdAt: 1,
      lastUsedAt: 2
    }
    legacy.put(reset)
    legacy.put({
      ...reset,
      toolSessionId: 'tool-b',
      welinkSessionId: 'wl-b',
      serialSessionId: 'orca-b'
    })
    expect(driver.push(null, 'private')).toBe('SESSION_AMBIGUOUS')
    expect(sent).toEqual([])
  })

  it('新建待识别会话不参与私聊推送目标选择', async () => {
    await driver.handleInvoke({ action: 'create_session', welinkSessionId: 'pending' })
    expect(driver.push(null, 'private')).toBe('SESSION_NOT_FOUND')
    await driver.handleInvoke(chatInvoke('hello'))
    expect(driver.push(null, 'private')).toBeNull()
  })

  it('重置模型上下文不会将另一条私聊误判为唯一推送目标', async () => {
    await driver.handleInvoke(chatInvoke('hello'))
    expect(driver.push(null, '通知')).toBeNull()
    const other = chatInvoke('hello')
    await driver.handleInvoke({
      ...other,
      welinkSessionId: 'wl-2',
      payload: { ...other.payload, toolSessionId: 'tool-2' }
    })
    await driver.handleInvoke(chatInvoke('/new'))
    expect(driver.push(null, '通知')).toBe('SESSION_AMBIGUOUS')
  })

  it('主动推送仅投递已建立的目标群，拒绝网页、空群号和错误目标', async () => {
    await driver.handleInvoke(chatInvoke('hello', 'group-9'))
    sent.length = 0
    const server = createWelinkPushServer((_name, group, text) => driver.push(group, text))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = server.address()
      if (!address || typeof address === 'string') {
        throw new Error('Missing listener')
      }
      const probe = await fetch(`http://127.0.0.1:${address.port}/push`, { method: 'HEAD' })
      expect(probe.headers.get('X-Monica-Push')).toBe('1')
      const post = (groupId?: string, headers = {}, text = '通知') =>
        fetch(`http://127.0.0.1:${address.port}/push`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ assistant: 'bot', groupId, text })
        })
      expect((await post('group-9', { Origin: 'https://example.org' })).status).toBe(403)
      expect((await post('')).status).toBe(400)
      expect((await post('group-9', {}, 'x'.repeat(65536))).status).toBe(413)
      expect((await post()).status).toBe(409)
      expect((await post('other')).status).toBe(409)
      expect(sent).toEqual([])
      expect(await (await post('group-9')).json()).toEqual({ success: true })
      expect(replies()).toContain('通知')
      expect(replies()).toContain('tool-1')
      expect(sessionTexts).toHaveLength(1)
    } finally {
      server.close()
    }
  })

  it('群聊图片标记消息进入会话，不被吞成「未知命令」', async () => {
    await driver.handleInvoke(chatInvoke(IMAGE_TEXT, 'group-9'))
    expect(sessionTexts).toEqual([`[WeLink 群 groupId=group-9 sender=user-1]\n${IMAGE_TEXT}`])
    expect(replies()).not.toContain('未知命令')
  })

  it('私聊图片标记消息同样进入会话', async () => {
    await driver.handleInvoke(chatInvoke(IMAGE_TEXT))
    expect(sessionTexts).toEqual([`[WeLink 私聊 sender=user-1]\n${IMAGE_TEXT}`])
    expect(replies()).not.toContain('未知命令')
  })

  it('真正的未知命令仍按命令应答，不进会话', async () => {
    await driver.handleInvoke(chatInvoke('/launch rocket', 'group-9'))
    expect(sessionTexts).toEqual([])
    expect(replies()).toContain('未知命令 /launch')
  })

  it('与图片标记前缀相似的未知命令不进会话', async () => {
    await driver.handleInvoke(chatInvoke('/:um_beginning'))
    expect(sessionTexts).toEqual([])
    expect(replies()).toContain('未知命令 /:um_beginning')
  })
})

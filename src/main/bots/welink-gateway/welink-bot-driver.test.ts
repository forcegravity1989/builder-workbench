// Issue #1050: WeLink 图片消息的原始文本以 /:um_begin{...}/:um_end 标记开头。命令分支曾把所有
// 以 / 开头的文本送进 routeCommand，图片标记不匹配任何已知命令、落到 default 被吞成「未知命令」，
// 群聊与私聊同分支同时命中（bridge 的同类守卫 MR #48 只修了私聊，因其群聊走命令白名单）。
// 这里看护：图片标记交回会话链路，真命令路由不受影响。
import { mkdirSync, readFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { WelinkBotDriverDeps } from './welink-bot-driver'
import { writeWelinkGroupParallel } from './welink-group-mode'
import { attachmentId } from './welink-attachment-quote'
import { context, mediaType, readAttachments, releaseAttachments } from './welink-business'
import { WelinkBotDriver } from './welink-bot-driver'
import { WelinkConversationStore } from './welink-conversation-map'
import { buildReplyFrames } from './welink-protocol'
import { createWelinkPushServer } from './welink-push-server'

import type { BotTurnEnd } from '../bot-run-turn-watch'
import { botMessageBody } from '../bot-run-message-body'
import { chatInvoke, createDriverDeps, SEND } from './welink-bot-driver.test-support'
import { installJournal } from './welink-progress.test-support'

const IMAGE_TEXT =
  '/:um_begin{https://clouddrive.example/file123|Img|20480|screenshot.png|tail;EC0DE}/:um_end'

describe('WelinkBotDriver 命令路由与图片标记', () => {
  let folder: string
  let sent: unknown[]
  let sessionTexts: string[]
  let deps: WelinkBotDriverDeps
  let driver: WelinkBotDriver

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'welink-driver-'))
    sent = []
    sessionTexts = []
    mkdirSync(join(folder, 'memory'))
    deps = createDriverDeps(folder, sent, sessionTexts)
    driver = new WelinkBotDriver(deps)
  })

  function answerMain() {
    deps.watchTurns = async () => ({
      next: async () => ({ outcome: 'success', message: '旧答案' }),
      dispose: () => {}
    })
  }

  it.each([
    ['/side', undefined],
    ['@测试助手 /btw', 'group']
  ])('插问 %s 回原聊天，续聊仍发给主任务', async (command, group) => {
    answerMain()
    await driver.handleInvoke(chatInvoke('主问题', group))
    const journal = installJournal(deps)
    journal.completed()
    if (!group) {
      deps.turnRunning = () => true
      journal.append('now', { kind: 'turn', turnId: 'now', state: 'running' })
    }
    const start = vi
      .spyOn(deps.sessions, 'startConversation')
      .mockResolvedValue({ ...SEND, sessionId: 'side' })
    const resume = vi.spyOn(deps.sessions, 'sendToSession')
    deps.watchTurns = async () => ({
      next: async () => ({ outcome: 'success', message: '插问答复' }),
      dispose: () => {}
    })
    const question = chatInvoke(`${command} 补充问题`, group)
    if (group) {
      await driver.handleInvoke({ ...question, welinkSessionId: 'another' })
      await driver.handleInvoke({
        ...question,
        welinkSessionId: undefined,
        payload: { ...question.payload, imGroupId: 'another' }
      })
      expect(start).not.toHaveBeenCalled()
      delete question.welinkSessionId
    }
    await driver.handleInvoke(question)
    expect(start.mock.calls[0][1]).toMatchObject({
      forkFrom: { sessionId: SEND.sessionId, throughItemId: 'answer' },
      text: expect.stringContaining('补充问题')
    })
    await vi.waitFor(() => expect(JSON.stringify(sent)).toContain('插问答复'))
    await driver.handleInvoke(chatInvoke('继续', group))
    expect(resume.mock.calls[0][1]).toBe(SEND.sessionId)
  })

  it('并行群插问隔离发送者，重置后拒绝交付', async () => {
    answerMain()
    writeWelinkGroupParallel('bot-1', true, folder)
    await driver.handleInvoke(chatInvoke('主问题', 'group'))
    const journal = installJournal(deps)
    journal.completed()
    const start = vi.spyOn(deps.sessions, 'startConversation')
    const other = chatInvoke('/btw 插问', 'group')
    Object.assign(other.payload!, { sendUserAccount: 'other' })
    await driver.handleInvoke(other)
    await driver.handleInvoke(chatInvoke('/btw', 'group'))
    expect(start).not.toHaveBeenCalled()
    await driver.handleInvoke(chatInvoke('/btw 插问', 'group'))
    const check = start.mock.calls[0][1].beforeDelivery
    expect(check?.()).toBe(true)
    await driver.handleInvoke(chatInvoke('/new', 'group'))
    expect(check?.()).toBe(false)
  })

  it('主任务创建和续聊发送期间 /btw 提示稍后再试，不分叉旧回答', async () => {
    answerMain()
    const journal = installJournal(deps)
    const first = Promise.withResolvers<typeof SEND>()
    const next = Promise.withResolvers<typeof SEND>()
    const start = vi.spyOn(deps.sessions, 'startConversation').mockReturnValueOnce(first.promise)
    const resume = vi.spyOn(deps.sessions, 'sendToSession').mockReturnValueOnce(next.promise)
    const ask = () => driver.handleInvoke(chatInvoke('/btw 进度', 'group'))
    const creating = driver.handleInvoke(chatInvoke('首轮', 'group'))
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
    await ask()
    expect(JSON.stringify(sent)).toContain('暂时读不到')
    first.resolve(SEND)
    await creating
    journal.completed()
    await vi.waitFor(() => expect(JSON.stringify(sent)).toContain('旧答案'))
    sent.length = 0
    const sending = driver.handleInvoke(chatInvoke('继续', 'group'))
    await vi.waitFor(() => expect(resume).toHaveBeenCalledOnce())
    await ask()
    expect(JSON.stringify(sent)).toContain('暂时读不到')
    expect(start).toHaveBeenCalledOnce()
    next.resolve(SEND)
    await sending
  })

  it('私聊插问不允许更换账号、群或会话号，也不覆盖原绑定', async () => {
    answerMain()
    await driver.handleInvoke(chatInvoke('主问题'))
    await vi.waitFor(() => expect(JSON.stringify(sent)).toContain('旧答案'))
    const original = { ...deps.conversations.get('tool-1')! }
    const host = vi.spyOn(deps, 'sessionHost')
    const start = vi.spyOn(deps.sessions, 'startConversation')
    const question = chatInvoke('/btw 进度')
    for (const [sendUserAccount, welinkSessionId, imGroupId] of [
      ['other', undefined],
      ['other', 'wl-1'],
      [' ', undefined],
      ['user-1', 'another'],
      ['user-1', undefined, 'group']
    ]) {
      await driver.handleInvoke({
        ...question,
        welinkSessionId,
        payload: { ...question.payload, sendUserAccount, imGroupId }
      })
      expect(host).not.toHaveBeenCalled()
      expect(start).not.toHaveBeenCalled()
      expect(deps.conversations.get('tool-1')).toEqual(original)
    }
    const legacy = { ...original, chatReceived: undefined, privateAccount: undefined }
    deps.conversations.put(legacy)
    await driver.handleInvoke(question)
    expect(host).not.toHaveBeenCalled()
    expect(deps.conversations.get('tool-1')).toEqual(legacy)

    deps.conversations.put(original)
    installJournal(deps).completed()
    const answer = Promise.withResolvers<BotTurnEnd>()
    const disposed = vi.fn()
    deps.watchTurns = async () => ({ next: () => answer.promise, dispose: disposed })
    start.mockResolvedValue({ ...SEND, sessionId: 'side' })
    await driver.handleInvoke(chatInvoke('/side 补充问题'))
    const check = start.mock.calls[0][1].beforeDelivery
    expect(check?.()).toBe(true)
    deps.conversations.put({ ...original, privateAccount: 'other' })
    expect(check?.()).toBe(false)
    answer.resolve({ outcome: 'success', message: '旧账号的插问答复' })
    await vi.waitFor(() => expect(disposed).toHaveBeenCalled())
    expect(JSON.stringify(sent)).not.toContain('旧账号的插问答复')
  })

  it.each([
    ['/btw', undefined],
    ['@测试助手 /btw', 'group']
  ])('首轮未答且缺少会话号时 %s 可先回答，/cancel 和续聊仍指向主任务', async (command, group) => {
    const main = Promise.withResolvers<BotTurnEnd>()
    const progress = `已核对发票 ${crypto.randomUUID()}`
    let sideReply = ''
    deps.watchTurns = async () => ({
      next: async (send) =>
        send.sessionId === SEND.sessionId
          ? main.promise
          : { outcome: 'success', message: sideReply },
      dispose: () => {}
    })
    await driver.handleInvoke(chatInvoke('核对发票', group))
    const journal = installJournal(deps)
    const userItemId = journal.submit(SEND.clientMessageId, sessionTexts[0])
    journal.append('now', { kind: 'turn', turnId: 'now', state: 'running', userItemId })
    journal.message('partial', 'assistant', progress, 'now')
    deps.turnRunning = () => true
    const start = vi
      .spyOn(deps.sessions, 'startConversation')
      .mockImplementation(async (_, { text, run }) => {
        const body = botMessageBody(text, run)
        sideReply = JSON.parse(text.slice(...body.quoted![0])).progress.at(-1)
        return { ...SEND, sessionId: 'side' }
      })
    const stop = vi.spyOn(deps, 'stopTurn').mockResolvedValue(false)
    const resume = vi.spyOn(deps.sessions, 'sendToSession')
    const question = chatInvoke(`${command} 现在在做什么`, group)
    delete question.welinkSessionId
    await driver.handleInvoke(question)
    expect(start).toHaveBeenCalledOnce()
    expect(start.mock.calls[0][1].text).toContain('核对发票')
    expect(start.mock.calls[0][1].forkFrom).toBeUndefined()
    await vi.waitFor(() => expect(JSON.stringify(sent)).toContain(progress))
    expect(stop).not.toHaveBeenCalled()
    await driver.handleInvoke(chatInvoke('/cancel', group))
    expect(stop).toHaveBeenCalledWith(SEND.sessionId)
    main.resolve({ outcome: 'success', message: '主任务后回' })
    await vi.waitFor(() => expect(JSON.stringify(sent)).toContain('主任务后回'))
    deps.turnRunning = () => false
    await driver.handleInvoke(chatInvoke('继续', group))
    expect(resume.mock.calls[0][1]).toBe(SEND.sessionId)
  })

  it('忙时 /btw 只引用本轮公开进展和工具状态，记录未就绪时不退回旧回答', async () => {
    deps.download = async () => {
      throw new Error('unavailable')
    }
    await driver.handleInvoke(chatInvoke(`整理${IMAGE_TEXT}本周计划`, 'group'))
    const journal = installJournal(deps)
    journal.completed()
    const start = vi.spyOn(deps.sessions, 'startConversation')
    const ask = () => {
      const question = chatInvoke('@测试助手 /btw 上一条到哪了', 'group')
      const extParameters = {
        businessExtParam: {
          chatHistory: [{ senderAccount: 'a', content: '旧记录', chatContentType: 0 }]
        }
      }
      return driver.handleInvoke({ ...question, payload: { ...question.payload, extParameters } })
    }
    await ask()
    expect(start).not.toHaveBeenCalled()
    expect(JSON.stringify(sent)).toContain('暂时读不到')
    deps.turnRunning = () => true
    const userItemId = journal.submit(SEND.clientMessageId, sessionTexts[0])
    journal.append('now', { kind: 'turn', turnId: 'now', state: 'running', userItemId })
    journal.message('thought', 'reasoning', '内部推理', 'now')
    journal.message('child', 'assistant', '子任务', 'now', 'worker')
    journal.message('queued', 'user', '待执行任务')
    journal.append(
      'read',
      {
        kind: 'tool-call',
        name: 'Read',
        state: 'completed',
        input: '参数',
        output: { head: '原始输出', byteLength: 12, digest: '', truncated: false }
      },
      'now'
    )
    journal.message(
      'partial',
      'assistant',
      '已核对第 37 项\n::orca-visual{file="chart.html" title="图表"}',
      'now'
    )
    journal.append(
      'search',
      { kind: 'tool-call', name: 'Search', state: 'running', input: '查询' },
      'now'
    )
    await ask()
    const { text, run, forkFrom } = start.mock.calls[0][1]
    expect(forkFrom).toBeUndefined()
    expect(text).toContain('到哪了')
    expect(text).not.toMatch(/旧答案|旧记录|内部推理|子任务|待执行任务|参数|原始输出|查询/)
    const body = botMessageBody(text, run)
    expect(JSON.parse(text.slice(...body.quoted![0]))).toEqual({
      task: '整理[附件]本周计划',
      progress: ['已核对第 37 项'],
      calls: 2,
      recentTools: [
        { name: 'Read', state: 'completed' },
        { name: 'Search', state: 'running' }
      ]
    })
    // The turn can finish while the snapshot is read.
    const running = await journal.reads.runningTurn({ root: true })
    vi.spyOn(journal.reads, 'runningTurn')
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce(null)
    await ask()
    expect(start).toHaveBeenCalledTimes(1)
    journal.submit('desktop', '桌面私有追加', 'now')
    journal.message('private', 'assistant', '桌面内容', 'now')
    await ask()
    expect(start).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(sent)).not.toContain('桌面')
  })

  afterEach(() => {
    driver.dispose()
    removeTreeSync(folder)
  })

  it('同群助手账号与群号分开，拒绝自提及、错配和歧义', async () => {
    const msg = chatInvoke('请总结刚才的讨论', '123#dig_self')
    const extParameters = {
      businessExtParam: {
        businessMessageId: 'mid',
        quoteMessageId: '9876543210987654321',
        atList: ['dig_self'],
        chatHistory: [
          { chatContentType: 'TEXT_MSG', senderAccount: 'test@example.org', content: '计划推迟' }
        ]
      }
    }
    await driver.handleInvoke({
      ...msg,
      payload: { ...msg.payload, sendUserAccount: 'dig_peer', extParameters }
    })
    expect(sessionTexts[0]).toContain('groupId=123 assistantAccount=dig_self sender=dig_peer')
    expect(sessionTexts[0]).toContain('不要转派')
    expect(sessionTexts[0]).toContain('计划推迟')
    expect(sessionTexts[0]).toContain('本群引用原消息 ID 9876543210987654321')
    expect(context(extParameters, null, '总结')).toEqual({ prefix: '', messageId: 'mid' })
    for (const question of [
      '你好',
      '刚才升级了',
      '请总结这份报告',
      '/:um_begin{总结群聊.docx}/:um_end'
    ]) {
      expect(context(extParameters, '123', question).prefix).not.toContain('计划推迟')
    }
    expect(
      context(
        { businessExtParam: { ...extParameters.businessExtParam, imGroupId: '456' } },
        '123',
        '请总结刚才的讨论'
      ).prefix
    ).toBe('本条提及账号 ["dig_self"]\n本次消息\n')
    expect(await driver.push('123', 'hi', ['dig_self'])).toBe('INVALID_MENTIONS')
    expect(await driver.push('123#dig_peer', 'hi')).toBe('SESSION_NOT_FOUND')
    expect(await driver.push('123', '@dig_peer hi', ['dig_peer', 'dig_peer'])).toBeNull()
    expect(JSON.stringify(sent)).toContain('"content":"@助手 hi"')
    expect(JSON.stringify(sent)).toContain('"atList":["dig_peer"]')
    expect(
      await driver.push('123', 'a@dig_peer.com @dig_peer2 @助手', ['dig_peer', 'a'])
    ).toBeNull()
    expect(JSON.stringify(sent)).toContain('"content":"@小张 a@dig_peer.com @dig_peer2 @助手"')
    const file = join(folder, 'memory', 'welink-mentions-123.json')
    const memory = JSON.parse(readFileSync(file, 'utf8'))
    expect(memory.dig_peer.name).toBe('助手')
    memory.dig_other = { name: '另一位', memberType: 'TYPE_AGENT_ASSISTANT' }
    writeFileSync(file, JSON.stringify(memory))
    const offline = vi.fn(async () => {
      throw new Error('CLI unavailable')
    })
    deps.resolveNames = offline
    const restarted = new WelinkBotDriver({
      ...deps,
      conversations: new WelinkConversationStore('bot-1', folder)
    })
    expect(await restarted.push('123', 'again', ['dig_peer', 'dig_other'])).toBeNull()
    expect(offline).not.toHaveBeenCalled()
    expect(await restarted.push('123', 'hi', ['dig_peer', 'unknown'])).toBeNull()
    expect(offline).toHaveBeenCalledWith(['unknown'])
    expect(JSON.stringify(sent)).toContain('"content":"@助手 @unknown hi"')
    expect(JSON.stringify(sent)).toContain('"atList":["dig_peer","unknown"]')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      unknown: {},
      dig_other: { memberType: 'TYPE_AGENT_ASSISTANT', name: '另一位' }
    })
    restarted.dispose()
    writeWelinkGroupParallel('bot-1', true, folder)
    await driver.handleInvoke(chatInvoke('/help', '123#dig_self'))
    await vi.waitFor(() => expect(JSON.stringify(sent)).toContain('@user-1'))
    expect(JSON.stringify(sent)).toContain('"atList":["user-1"]')
    await driver.handleInvoke({ ...msg, payload: { ...msg.payload, toolSessionId: 'tool-2' } })
    expect(await driver.push('123', 'hi')).toBe('SESSION_AMBIGUOUS')
  })

  it('群聊仅在整条回复为 NO_REPLY 时跳过投递和提及', async () => {
    writeWelinkGroupParallel('bot-1', true, folder)
    for (const message of [
      'NO_REPLY',
      '  NO_REPLY\n',
      '普通回复',
      '说明 NO_REPLY 的用途',
      'NO_REPLY是什么意思？'
    ]) {
      const dispose = vi.fn()
      deps.watchTurns = async () => ({
        next: async () => ({ outcome: 'success', message }),
        dispose
      })
      await driver.handleInvoke(chatInvoke('question', '123#dig_self'))
      await vi.waitFor(() => expect(dispose).toHaveBeenCalled())
      if (message.trim() === 'NO_REPLY') {
        expect(sent).toHaveLength(0)
      } else {
        await vi.waitFor(() => expect(sent).toHaveLength(4))
        expect(sent[1]).toMatchObject({
          event: {
            properties: {
              content: `@小张 ${message}`,
              extParameters: { businessExtParam: { atList: ['user-1'] } }
            }
          }
        })
        sent.length = 0
      }
    }
  })

  it('附件按顺序下载并清理，失败不泄露访问码', async () => {
    const img =
      '/:um_begin{https://clouddrive.huawei.com/f/example|Img|3|a.png|0|1;1;secret|expire:0}/:um_end'
    const file = img.replace('|Img|', '|File|')
    const video = img.replace('|Img|', '|Video|').replace('expire:0', 'expire:0|solidType:0|;;;')
    expect([img, file, video, `图${img}`, img + file].map(mediaType)).toEqual([
      'PICTURE_MSG',
      'FILE_MSG',
      'VIDEO_MSG',
      'IMAGESPAN_MSG',
      'invalid'
    ])
    await driver.handleInvoke(chatInvoke('hello', '123'))
    expect(await driver.push('123', file)).toBeNull()
    expect(sent).toMatchObject([
      { event: { protocol: 'cloud', type: 'step.start' }, businessPushType: 'active_push' },
      {
        event: {
          type: 'text.done',
          properties: {
            content: file,
            extParameters: { businessExtParam: { messageType: 'FILE_MSG' } }
          }
        }
      },
      { event: { type: 'step.done' } },
      { type: 'tool_done' }
    ])
    const quoteMessageId = '9876543210987654321'
    const group = '1234567890123456789'
    const row = JSON.stringify({
      sender: 'dig_self',
      content: img,
      serverSendTime: 100,
      groupId: 'G',
      msgId: 'I'
    })
      .replace('"G"', group)
      .replace('"I"', quoteMessageId)
    const history = (rows: string) =>
      attachmentId(`{"respData":{"chatInfo":[${rows}]}}`, group, 'dig_self', img, 100)
    expect(history(row)).toBe(quoteMessageId)
    expect(history(`${row},${row}`)).toBeNull()
    expect(history(row.replace(group, '123'))).toBeUndefined()
    expect(history(row.replace('dig_self', 'dig_other'))).toBeUndefined()
    expect(history(row.replace(':100,', ':99,'))).toBeUndefined()
    await driver.handleInvoke(chatInvoke('hello', '123#dig_self'))
    deps.findAttachment = async () => {
      expect(await driver.push('123', img)).toBe('MEDIA_PENDING')
      expect(await driver.push('123', img, ['a'])).toBe('MEDIA_PENDING')
      return quoteMessageId
    }
    sent.length = 0
    expect(await driver.push('123', `@dig_peer 读图${img}`, ['dig_peer'])).toBeNull()
    expect(sent[1]).toMatchObject({
      event: {
        properties: {
          content: img,
          extParameters: { businessExtParam: { messageType: 'PICTURE_MSG' } }
        }
      }
    })
    expect(JSON.stringify(sent[1])).not.toContain('atList')
    expect(sent[5]).toMatchObject({
      event: {
        properties: {
          content: '@助手 读图',
          extParameters: { businessExtParam: { quoteMessageId, atList: ['dig_peer'] } }
        }
      }
    })
    expect(await driver.push('123', img + file, ['a'])).toBe('INVALID_MEDIA')
    expect(await driver.push('123', file.slice(0, -1), ['a'])).toBe('INVALID_MEDIA')
    expect(sent).toHaveLength(8)
    deps.findAttachment = async () => quoteMessageId
    expect(await driver.push('123', `${file}请看表格`, ['a'])).toBeNull()
    expect(sent[9]).toMatchObject({ event: { properties: { content: file } } })
    expect(sent[13]).toMatchObject({
      event: {
        properties: {
          content: '@小张 请看表格',
          extParameters: { businessExtParam: { quoteMessageId, atList: ['a'] } }
        }
      }
    })
    deps.findAttachment = async () => undefined
    expect(await driver.push('123', file, ['a'])).toBe('MEDIA_SUBMITTED_MENTION_UNCONFIRMED')
    expect(sent).toHaveLength(20)
    deps.findAttachment = async () => {
      await driver.handleInvoke(chatInvoke('switch', '456#dig_self'))
      return quoteMessageId
    }
    expect(await driver.push('123', img, ['a'])).toBe('MEDIA_SUBMITTED_MENTION_UNCONFIRMED')
    expect(sent).toHaveLength(24)
    const frames = buildReplyFrames('tool-1', 'ok', { quoteMessageId }, 'trace')
    expect(
      frames.every(
        (frame) =>
          'traceId' in frame && frame.traceId === 'trace' && frame.businessPushType === 'q_a'
      )
    ).toBe(true)
    expect(frames[1]).toMatchObject({
      event: { properties: { extParameters: { businessExtParam: { quoteMessageId } } } }
    })
    const dirs: string[] = []
    try {
      const verified = img.replace('expire:0', 'expire:0;md5:900150983CD24FB0D6963F7D28E17F72')
      const corrupt = verified.replace('90015098', '00000000')
      const body = await readAttachments(
        `${verified}中间${file}${video}末尾${corrupt}`,
        dirs,
        async (args) => {
          expect(args.at(-1)).toBe('secret')
          if (dirs.length !== 2) {
            writeFileSync(join(args[args.indexOf('--output') + 1], 'sample'), 'abc')
          }
        }
      )
      expect(body).toMatch(/sample.*中间.*校验失败.*sample.*末尾.*校验失败/)
      expect(body).not.toContain('secret')
    } finally {
      releaseAttachments(dirs)
    }
    await vi.waitFor(() => expect(dirs.some((dir) => existsSync(dir))).toBe(false))

    const bot = deps.getBot()
    if (!bot) {
      throw new Error('Missing test bot')
    }
    deps.getBot = () => ({ ...bot, paused: true })
    let path = ''
    deps.download = async (args) => {
      path = join(args[args.indexOf('--output') + 1], 'sample')
      writeFileSync(path, 'abc')
    }
    await driver.handleInvoke(chatInvoke(file, '123'))
    expect(path).toBe('')
    expect(JSON.stringify(sent)).toContain('机器人已暂停')
    deps.getBot = () => ({ ...bot, paused: false })
    let complete: (() => void) | undefined
    deps.watchTurns = async (shared) => ({
      next: async () => {
        if (!shared) {
          return { unavailable: 'shared' }
        }
        await new Promise<void>((resolve) => {
          complete = resolve
        })
        return { outcome: 'failure', message: 'shared failure' }
      },
      dispose: () => {}
    })
    const previous = sent.length
    await driver.handleInvoke(chatInvoke(file, '123'))
    await vi.waitFor(() => expect(complete).toBeDefined())
    expect(existsSync(path)).toBe(true)
    complete?.()
    await vi.waitFor(() => expect(existsSync(path)).toBe(false))
    expect(sent).toHaveLength(previous)

    for (const message of [img, file, img + file]) {
      sent.length = 0
      deps.watchTurns = async () => ({
        next: async () => ({ outcome: 'success', message }),
        dispose: () => {}
      })
      await driver.handleInvoke(chatInvoke('reply', '123'))
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0))
      if (message === img + file) {
        expect(replies()).not.toContain('secret')
        expect(replies()).toContain('附件格式不支持')
      } else {
        expect(replies()).toContain(message === img ? 'PICTURE_MSG' : 'FILE_MSG')
      }
    }
  })

  const replies = (): string => sent.map((frame) => JSON.stringify(frame)).join('\n')

  it('升级后旧版已重置的私聊仍阻止误发给另一人', async () => {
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
    expect(await driver.push(null, 'private')).toBe('SESSION_AMBIGUOUS')
    expect(sent).toEqual([])
  })

  it('新建待识别会话不参与私聊推送目标选择', async () => {
    await driver.handleInvoke({ action: 'create_session', welinkSessionId: 'pending' })
    expect(await driver.push(null, 'private')).toBe('SESSION_NOT_FOUND')
    await driver.handleInvoke(chatInvoke('hello'))
    expect(await driver.push(null, 'private')).toBeNull()
  })

  it('重置模型上下文不会将另一条私聊误判为唯一推送目标', async () => {
    await driver.handleInvoke(chatInvoke('hello'))
    expect(await driver.push(null, '通知')).toBeNull()
    const other = chatInvoke('hello')
    await driver.handleInvoke({
      ...other,
      welinkSessionId: 'wl-2',
      payload: { ...other.payload, toolSessionId: 'tool-2' }
    })
    await driver.handleInvoke(chatInvoke('/new'))
    expect(await driver.push(null, '通知')).toBe('SESSION_AMBIGUOUS')
  })

  it('主动推送仅投递已建立的目标群，拒绝网页、空群号和错误目标', async () => {
    await driver.handleInvoke(chatInvoke('hello', '12345#dig_self'))
    sent.length = 0
    const server = createWelinkPushServer(
      (_name, group, text, list) => driver.push(group, text, list),
      async (_assistant, id) =>
        id === '12345' ? { ok: true, spaceId: '88' } : { ok: false, reason: 'GROUP_NOT_BOUND' }
    )
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = server.address()
      if (!address || typeof address === 'string') {
        throw new Error('Missing listener')
      }
      const lookup = (groupId: unknown, extra = {}) =>
        fetch(`http://127.0.0.1:${address.port}/group-space`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assistant: 'bot', groupId, groupName: 'Alpha', ...extra })
        })
      expect(await (await lookup('12345')).json()).toEqual({ success: true, spaceId: '88' })
      expect((await lookup('12345', { groupName: undefined })).status).toBe(200)
      expect((await lookup('12345', { groupName: 42 })).status).toBe(400)
      expect((await lookup('12346')).status).toBe(409)
      expect((await lookup(12345)).status).toBe(400)
      expect((await lookup('12345', { text: 'no' })).status).toBe(400)
      const probe = await fetch(`http://127.0.0.1:${address.port}/push`, { method: 'HEAD' })
      expect(probe.headers.get('X-Monica-Push')).toBe('1')
      const post = (groupId?: string, headers = {}, text = '通知', atAccountList?: unknown) =>
        fetch(`http://127.0.0.1:${address.port}/push`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ assistant: 'bot', groupId, text, atAccountList })
        })
      expect((await post('12345', { Origin: 'https://example.org' })).status).toBe(403)
      expect((await post('')).status).toBe(400)
      expect((await post('12345', {}, 'x'.repeat(65536))).status).toBe(413)
      expect((await post()).status).toBe(409)
      expect((await post('other')).status).toBe(409)
      for (const bad of [[], [''], ['a b'], ['@foo'], [42], 'alice']) {
        expect((await post('12345', {}, 'hi', bad)).status).toBe(400)
      }
      expect((await post(undefined, {}, 'hi', ['a'])).status).toBe(400)
      expect(sent).toEqual([])
      // 群会话的普通回复仍在等待模型结束，独立的进度推送应立即到达且不点名。
      const progress = '正在核对群空间，文件尚未发送。'
      expect((await post('12345', {}, progress)).status).toBe(200)
      expect(JSON.stringify(sent)).toContain(progress)
      expect(JSON.stringify(sent)).not.toContain('atList')
      sent.length = 0
      expect((await post('12345', {}, 'hi', ['a', 'dig_demo', 'a'])).status).toBe(200)
      expect(sent[1]).toMatchObject({
        event: {
          type: 'text.done',
          properties: {
            content: '@小张 @助手 hi',
            extParameters: { businessExtParam: { atList: ['a', 'dig_demo'] } }
          }
        }
      })
      expect(await (await post('12345')).json()).toEqual({ success: true })
      expect(replies()).toContain('通知')
      expect(replies()).toContain('tool-1')
      const img =
        '/:um_begin{https://clouddrive.huawei.com/f/demo|Img|3|a.png|0|1;1;|expire:0}/:um_end'
      const video =
        '/:um_begin{https://clouddrive.huawei.com/f/demo|Video|9|a.mp4|2|2;2;|expire:0|solidType:0|;;;}/:um_end'
      const variant = img
        .replace('clouddrive.huawei.com', 'CloudDrive.HUAWEI.com:443')
        .replace('a.png', '预算{乙}📎.png')
      expect(mediaType(variant)).toBe('PICTURE_MSG')
      for (const bad of [
        '/p/demo',
        '/F/demo',
        '/f/demo?x=1',
        '/f/demo#x',
        '/f/../demo',
        '/f/demo/'
      ]) {
        expect(mediaType(img.replace('/f/demo', bad))).toBe('invalid')
      }
      for (const host of [
        'clouddrive.huawei.com.evil',
        'user@clouddrive.huawei.com',
        'clouddrive.huawei.com:444',
        'clouddrive.huawei.com/..'
      ]) {
        expect(mediaType(img.replace('clouddrive.huawei.com', host))).toBe('invalid')
      }
      for (const field of ['expire: 1', ' MD5:bad', 'objectId: abc']) {
        expect(mediaType(img.replace('expire:0', field))).toBe('invalid')
      }
      const quoteMessageId = '9876543210987654321'
      type ReplyBusiness = NonNullable<Parameters<typeof buildReplyFrames>[2]>
      const frame = (content: string, businessExtParam: ReplyBusiness) => [
        { event: { type: 'step.start' }, businessPushType: 'active_push' },
        {
          event: { type: 'text.done', properties: { content, extParameters: { businessExtParam } } }
        },
        { event: { type: 'step.done' } },
        { type: 'tool_done' }
      ]
      sent.length = 0
      expect(await (await post('12345', {}, `周五发布${img}`)).json()).toEqual({ success: true })
      expect(sent).toMatchObject(frame(`周五发布${img}`, { messageType: 'IMAGESPAN_MSG' }))
      expect(JSON.stringify(sent)).not.toMatch(/atList|quoteMessageId/)
      sent.length = 0
      deps.findAttachment = async () => quoteMessageId
      expect(await (await post('12345', {}, video, ['a'])).json()).toEqual({ success: true })
      expect(sent).toMatchObject([
        ...frame(video, { messageType: 'VIDEO_MSG' }),
        ...frame('@小张 请查看视频', { quoteMessageId, atList: ['a'] })
      ])
      expect(JSON.stringify(sent.slice(0, 4))).not.toMatch(/atList|quoteMessageId/)
      expect(sessionTexts).toHaveLength(1)
    } finally {
      server.close()
    }
  })

  it('群聊图片标记消息进入会话，不被吞成「未知命令」', async () => {
    await driver.handleInvoke(chatInvoke(IMAGE_TEXT, 'group-9'))
    expect(sessionTexts).toEqual([
      `[WeLink 群 groupId=group-9 sender=user-1]\n[附件失效或格式不支持，请补发]`
    ])
    expect(replies()).not.toContain('未知命令')
  })

  it('私聊图片标记消息同样进入会话', async () => {
    await driver.handleInvoke(chatInvoke(IMAGE_TEXT))
    expect(sessionTexts).toEqual([`[WeLink 私聊 sender=user-1]\n[附件失效或格式不支持，请补发]`])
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

import { expect, test } from '@playwright/test'
import { makeTestBot } from '../../../../src/shared/bots/bot.test-fixture'
import { loadTeamAccess } from './team-access-loader'
import { ruleCase } from '../../support/rule'

test(
  ...ruleCase(
    {
      id: 'M208-15',
      title: '只读直连按原名和编号请求已收回助手，与不存在的助手得到相同拒绝',
      scene: '一台电脑曾按名称和编号联系团队助手。主人收回该助手，并允许这台电脑接单和外发文件。',
      precondition:
        '同一内存配对库中有另一位团队助手和一位始终未公开的助手。模拟本机目录和来访者身份。',
      action:
        '按名和编号分别形成待办，收回后开启两项电脑许可，再按两种旧地址和不存在的地址分别发新任务',
      expected:
        '只列仍公开的候选，三次错误除原输入外一致。不新增来往、待办、收件、执行请求、通知或回执。两项电脑许可仍有效。',
      conditions: ['target/direct'],
      scope: '检验直连收件处理器与本机队列，未联网、启动模型、发送文件或检查系统通知。'
    },
    async () => {
      const api = await loadTeamAccess()
      const db = new api.OrchestrationDb(':memory:')
      try {
        const device = 'visitor'
        const environmentId = api.incomingId(device)
        let target = makeTestBot({ id: 'writer', name: '起草助手', teamVisibility: 'team' })
        const retained = makeTestBot({ id: 'review', name: '校对助手', teamVisibility: 'team' })
        const privateBot = makeTestBot({
          id: 'hidden',
          name: '私人笔记',
          teamVisibility: 'personal'
        })
        let notices = 0
        const host = {
          bots: {
            list: () => [target, retained, privateBot],
            enabled: () => true,
            update: async (id: string, apply: (bot: typeof target) => Partial<typeof target>) => {
              expect(id).toBe(target.id)
              target = { ...target, ...apply(target) }
              return target
            }
          },
          getOrchestrationDb: () => db,
          readPairedDeviceName: (id: string) => (id === device ? '测试机' : null),
          readMachineName: () => '主机',
          notifyBotsChanged: () => {
            notices++
          }
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: direct admission uses the isolated pairing store and the three local directory entries.
        const runtime = host as unknown as Parameters<typeof api.deliverPeerMailToBot>[0]
        const request = (key: string) => ({
          conversationId: api.generateId('peerconv'),
          messageId: api.generateId('msg'),
          to: `bot:${key}`,
          senderLabel: '同事',
          subject: '待办核对',
          type: 'question' as const
        })
        const send = (mail: ReturnType<typeof request>) =>
          api.deliverPeerMailToBot(runtime, mail, 'fingerprint', undefined, null, undefined, device)
        const addresses = [target.name, target.id]
        for (const key of addresses) {
          const mail = request(key)
          expect(await send(mail)).toBe('waiting')
          expect(api.getPairedServerAsk(db, mail.messageId)).toMatchObject({
            bot_id: target.id,
            state: 'card',
            environment_id: environmentId
          })
        }
        expect(notices).toBeGreaterThan(0)
        await api.updateBot(
          { botId: target.id, updates: { teamVisibility: 'personal' } },
          { runtime, caller: { kind: 'desktop' } }
        )
        expect(target.teamVisibility).toBe('personal')
        const keys = [environmentId, api.fileKey(environmentId)]
        for (const serverKey of keys) {
          api.setPairedServerAccess(db, { serverKey, environmentId, state: 'allowed' })
        }
        const before = notices
        const errors = []
        for (const key of [...addresses, 'absent']) {
          const mail = request(key)
          const failure = await send(mail).then(
            () => null,
            (error: unknown) => error
          )
          expect(failure).toMatchObject({
            code: 'bot_not_found',
            message: expect.stringContaining(retained.name)
          })
          if (!(failure instanceof Error)) {
            throw new Error('缺少投递错误')
          }
          const text = failure.message.replace(key, '<input>')
          for (const hidden of [privateBot.name, privateBot.id, target.name, target.id]) {
            expect(text).not.toContain(hidden)
          }
          errors.push(text)
          expect(api.getPairedServerAsk(db, mail.messageId)).toBeUndefined()
          expect(db.getPeerMailConversation(mail.conversationId)).toBeUndefined()
          expect(db.getMessageById(mail.messageId)).toBeUndefined()
          expect(db.getBotRequest(mail.messageId)).toBeUndefined()
          expect(db.getPeerMailMessage(mail.messageId)).toBeUndefined()
          expect(
            db.db
              .prepare('SELECT message_id FROM federation_relay_items WHERE dispatch_id=?')
              .all(mail.conversationId)
          ).toEqual([])
        }
        expect(new Set(errors).size).toBe(1)
        expect(notices).toBe(before)
        for (const key of keys) {
          expect(api.getPairedServerAccess(db, key)).toEqual({ environmentId, state: 'allowed' })
        }
        return '两种原地址均能形成待办。收回后两项许可仍开启，三次拒绝只提示校对助手，主机没有新增会话、收件、执行请求、待办通知或回执。'
      } finally {
        db.close()
      }
    }
  )
)

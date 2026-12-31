import { expect, test } from '@playwright/test'
import { makeTestBot } from '../../../../src/shared/bots/bot.test-fixture'
import { loadTeamAccess } from './team-access-loader'
import { ruleCase } from '../../support/rule'

test(
  ...ruleCase(
    {
      id: 'M208-14',
      title: '退信确认后重开数据库，再配对时不能把旧任务带给重新公开的助手',
      scene: '团队助手有一条已允许但未执行的任务。主人收回助手，对方确认收到退信。',
      precondition: '使用测试目录中的独立配对数据库，模拟同一来源的前后两份配对身份。',
      action: '重开数据库并重新公开，重放原任务。移除配对后再重试，并分别从旧会话和新会话发新请求',
      expected:
        '旧请求始终无待办、执行、收件和重复退信。重新配对后旧会话拒绝新请求，新会话只产生一张待批卡。',
      conditions: ['revoke/retry'],
      scope:
        '真实收件、更新、退信回执和移除配对处理器。只重开数据库，未重启桌面、联网配对或检查文件。'
    },
    async () => {
      const api = await loadTeamAccess()
      const file = test.info().outputPath('retry.sqlite')
      const server = {
        environmentId: 'old-pair',
        serverKey: 'office',
        serverName: '测试机',
        pairing: 'first',
        wire: {
          session: 'one',
          installationId: '5d0c3c5e-0a8b-4b8e-9f3e-1c2d3e4f5a6b',
          name: '测试机'
        }
      }
      const replacement = {
        ...server,
        environmentId: 'new-pair',
        pairing: 'second',
        wire: { ...server.wire, session: 'two' }
      }
      const request = (conversationId = api.generateId('peerconv')) => ({
        conversationId,
        messageId: api.generateId('msg'),
        kind: 'client_ask',
        payload: JSON.stringify({
          to: 'bot:writer',
          senderLabel: '同事',
          subject: '起草',
          rootSession: 'guest-chat'
        })
      })
      const old = request()
      let target = makeTestBot({
        id: 'writer',
        name: '起草',
        teamVisibility: 'team',
        chatSessionId: 'writer-chat'
      })
      const open = () => {
        const db = new api.OrchestrationDb(file)
        const host = {
          bots: {
            list: () => [target],
            enabled: () => true,
            update: async (id: string, apply: (bot: typeof target) => Partial<typeof target>) => {
              expect(id).toBe(target.id)
              target = { ...target, ...apply(target) }
              return target
            }
          },
          getOrchestrationDb: () => db,
          readMachineName: () => '测试主机',
          notifyBotsChanged: () => {}
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: isolated bot directory and host notifications; all pairing records use the test database.
        const runtime = host as unknown as Parameters<typeof api.importPairedServerItem>[0]
        return {
          db,
          runtime,
          change: (teamVisibility: 'personal' | 'team') =>
            api.updateBot(
              { botId: target.id, updates: { teamVisibility } },
              { runtime, caller: { kind: 'desktop' } }
            )
        }
      }
      const initial = open()
      try {
        const { db, runtime } = initial
        api.setPairedServerAccess(db, { ...server, state: 'allowed' })
        await api.importPairedServerItem(runtime, db, server, old)
        expect(api.getPairedServerAsk(db, old.messageId)).toMatchObject({
          state: 'admit',
          bot_id: target.id
        })
        await initial.change('personal')
        expect(target.teamVisibility).toBe('personal')
        const replies = db.listPendingFederationRelay(old.conversationId, 'to_home')
        expect(replies).toHaveLength(1)
        expect(replies[0].message_id).toBe(`${old.messageId}_declined`)
        db.acknowledgeFederationRelay({
          dispatchId: old.conversationId,
          direction: 'to_home',
          throughSequence: replies[0].sequence
        })
        expect(db.listPendingFederationRelay(old.conversationId, 'to_home')).toEqual([])
      } finally {
        initial.db.close()
      }
      const reopened = open()
      const { db, runtime } = reopened
      try {
        const absent = (id: string) => {
          expect(api.getPairedServerAsk(db, id)).toBeUndefined()
          expect(db.getMessageById(id)).toBeUndefined()
          expect(db.getBotRequest(id)).toBeUndefined()
          expect(db.getPeerMailMessage(id)).toBeUndefined()
        }
        const retry = async (link: typeof server) => {
          expect(await api.importPairedServerItem(runtime, db, link, old)).toEqual({ card: false })
          absent(old.messageId)
          expect(db.listPendingFederationRelay(old.conversationId, 'to_home')).toEqual([])
          expect(
            db.db
              .prepare(
                "SELECT message_id FROM federation_relay_items WHERE dispatch_id=? AND direction='to_home'"
              )
              .all(old.conversationId)
          ).toEqual([{ message_id: `${old.messageId}_declined` }])
        }
        await reopened.change('team')
        expect(target.teamVisibility).toBe('team')
        expect(api.getPairedServerAccess(db, server.serverKey)?.state).toBe('allowed')
        await retry(server)
        const control = request()
        await api.importPairedServerItem(runtime, db, server, control)
        expect(api.getPairedServerAsk(db, control.messageId)?.state).toBe('admit')
        api.settleRemovedPairedServerAsks(runtime, server.environmentId)
        expect(api.getPairedServerAccess(db, server.serverKey)).toBeNull()
        absent(control.messageId)
        await retry(replacement)
        const stale = request(old.conversationId)
        await expect(api.importPairedServerItem(runtime, db, replacement, stale)).rejects.toThrow(
          /belongs to another server/
        )
        absent(stale.messageId)
        const fresh = request()
        expect(await api.importPairedServerItem(runtime, db, replacement, fresh)).toEqual({
          card: true
        })
        expect(api.getPairedServerAsk(db, fresh.messageId)).toMatchObject({
          state: 'card',
          bot_id: target.id,
          environment_id: replacement.environmentId
        })
        expect(db.db.prepare('SELECT message_id FROM paired_server_asks').all()).toEqual([
          { message_id: fresh.messageId }
        ])
        return '退信确认后重开数据库，原任务仍无执行记录。同一配对的新任务可排队，移除后失效。换配对后旧会话被拒，只有新会话的一张待批卡。'
      } finally {
        db.close()
      }
    }
  )
)

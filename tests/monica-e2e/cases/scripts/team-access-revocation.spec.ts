import { expect, test } from '@playwright/test'
import { makeTestBot } from '../../../../src/shared/bots/bot.test-fixture'
import { PAIRED_CLIENT_BOTS_MAX } from '../../../../src/shared/rpc-contract/orchestration/orchestration-peer-mail-params'
import { loadTeamAccess } from './team-access-loader'
import { ruleCase } from '../../support/rule'

const server = {
  environmentId: 'env_s',
  serverName: 'Build Box',
  serverKey: 'server_key',
  pairing: 'fp_a',
  wire: { session: 's', installationId: '5d0c3c5e-0a8b-4b8e-9f3e-1c2d3e4f5a6b', name: 'Mac' }
}

async function allowedServer() {
  const { OrchestrationDb, setPairedServerAccess, ...api } = await loadTeamAccess()

  const db = new OrchestrationDb(':memory:')
  setPairedServerAccess(db, { ...server, state: 'allowed' })
  return { db, ...api }
}

test(
  ...ruleCase(
    {
      id: 'M527852586876898678815984845751-04',
      title: '反向连接查询助手，个人和暂停的助手不占名额，也不让名单误报还有更多',
      scene: '同事已获派单许可，排在最前面的都是个人助手和暂停的团队助手。',
      precondition: '使用内存配对记录。可接单的团队助手数量正好达到单次返回上限。',
      action: '读取反向名单，再增加一位团队助手、将他收回，最后只留下个人和暂停的助手',
      expected:
        '每次返回的姓名和编号都对应可接单助手。只有超出上限时报告还有更多，空名单不透露隐藏数量。',
      conditions: ['discovery/limit'],
      scope: '核对反向拉取请求中实际公布的名单和截断标记。未建立网络连接或检查窗口。'
    },
    async () => {
      const { db, pairedServerPullParams } = await allowedServer()
      try {
        const visible = Array.from({ length: PAIRED_CLIENT_BOTS_MAX }, (_, i) => ({
          id: `team-${i}`,
          name: `协作${i}`
        }))
        const hidden = [
          makeTestBot({ id: 'legacy', name: '升级前' }),
          makeTestBot({ id: 'private', name: '个人', teamVisibility: 'personal' }),
          makeTestBot({ id: 'paused', name: '暂停', teamVisibility: 'team', paused: true })
        ]
        const bots = [
          ...hidden,
          ...visible.map((bot) => makeTestBot({ ...bot, teamVisibility: 'team' }))
        ]
        const pull = () =>
          pairedServerPullParams({ bots: { enabled: () => true, list: () => bots } }, db, server)
            .clientAsks
        const full = pull()
        expect(full?.bots).toEqual(visible)
        expect(full).not.toHaveProperty('moreBots')
        const extra = makeTestBot({ id: 'extra', name: '新增', teamVisibility: 'team' })
        bots.push(extra)
        expect(pull()).toMatchObject({ bots: visible, moreBots: true })
        extra.teamVisibility = 'personal'
        const reduced = pull()
        expect(reduced?.bots).toEqual(visible)
        expect(reduced).not.toHaveProperty('moreBots')
        bots.splice(hidden.length)
        expect(pull()).toEqual({ ...server.wire, acceptsFiles: true, bots: [] })
        return `前排有隐藏助手时返回 ${full?.bots?.length} 位，新增时标记还有更多，收回后返回 ${reduced?.bots?.length} 位且标记消失。仅剩隐藏助手时名单为空。`
      } finally {
        db.close()
      }
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M208-12',
      title: '收回助手并确认退信后，重新公开或重新配对也不会执行旧请求',
      scene: '同一台电脑获准向两位团队助手派单。第二位助手恰好与第一位的编号同名。',
      precondition:
        '只走反向请求。临时磁盘数据库保存真实许可和队列，模拟助手目录、调用者身份和权限变化。',
      action:
        '完全访问者收回第一位助手，按旧编号重发。降级后尝试公开，在退信签收前、签收并重开后各重新公开并重试原任务，最后重新配对',
      expected:
        '原任务退出执行队列，旧编号与不存在的目标同样被拒。原窗口和模型不能公开。重新公开后只有新请求可入队，解除配对前另一位助手的队列和整机许可不变。重新配对后只有新会话能提交新任务。',
      conditions: ['revoke/queue', 'target/reverse', 'revoke/retry'],
      related: { M527852586876898678815984845751: ['visibility/manage', 'visibility/agent'] },
      scope:
        '核对可见范围写入处理器、反向收件、退信及执行队列。数据库重开并模拟新配对，未启动模型、联网或重启桌面。'
    },
    async () => {
      const file = test.info().outputPath('retry.sqlite')
      const {
        OrchestrationDb,
        setPairedServerAccess,
        settleRemovedPairedServerAsks,
        updateBot,
        importPairedServerItem,
        generateId,
        getPairedServerAccess,
        getPairedServerAsk
      } = await loadTeamAccess()
      let db = new OrchestrationDb(file)
      try {
        setPairedServerAccess(db, { ...server, state: 'allowed' })
        let target = makeTestBot({ id: 'docs', name: '文档', teamVisibility: 'team' })
        const other = makeTestBot({ id: 'notes', name: 'docs', teamVisibility: 'team' })
        const host = {
          bots: {
            list: () => [target, other],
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
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the local bot directory, notifications and in-memory queue are used.
        const runtime = host as unknown as Parameters<typeof importPairedServerItem>[0]
        let access: 'full' | 'team-read' = 'full'
        const peer = { kind: 'paired-device', deviceId: 'guest' } as const
        type Context = Parameters<typeof updateBot>[1]
        const change = (
          caller: NonNullable<Context['caller']>,
          teamVisibility: 'personal' | 'team'
        ) =>
          updateBot(
            { botId: target.id, updates: { teamVisibility } },
            {
              runtime,
              caller,
              ...(caller.kind === 'paired-device'
                ? {
                    pairedDeviceId: caller.deviceId,
                    accessMode: 'full' as const,
                    currentPairedAccess: () => access
                  }
                : {})
            }
          )
        const request = (id: string, conversationId = generateId('peerconv')) => ({
          conversationId,
          messageId: generateId('msg'),
          kind: 'client_ask',
          payload: JSON.stringify({
            to: `bot:${id}`,
            senderLabel: '同事',
            subject: '校对',
            rootSession: 'guest-chat'
          })
        })
        const send = (item: ReturnType<typeof request>) =>
          importPairedServerItem(runtime, db, server, item)
        const queued = (item: ReturnType<typeof request>) => getPairedServerAsk(db, item.messageId)
        const rejected = (item: ReturnType<typeof request>) => {
          expect(queued(item)).toBeUndefined()
          expect(db.getMessageById(item.messageId)).toBeUndefined()
          expect(db.getBotRequest(item.messageId)).toBeUndefined()
          expect(db.getPeerMailMessage(item.messageId)).toBeUndefined()
          const replies = db.db
            .prepare(
              "SELECT payload FROM federation_relay_items WHERE dispatch_id=? AND direction='to_home'"
            )
            .all(item.conversationId)
          expect(replies).toHaveLength(1)
          const notice = JSON.parse(String(replies[0].payload))
          expect(notice).toMatchObject({
            replyTo: item.messageId,
            notice: { requestId: item.messageId }
          })
          expect(JSON.stringify(notice)).not.toContain(target.name)
          expect(JSON.stringify(notice)).not.toContain(other.id)
          return String(notice.body)
        }
        const old = request(target.id)
        const retained = request(other.id)
        await send(old)
        await send(retained)
        expect(queued(old)).toMatchObject({ bot_id: target.id, state: 'admit' })
        const before = queued(retained)
        expect(before).toMatchObject({ bot_id: other.id, state: 'admit' })
        await change(peer, 'personal')
        expect(target.teamVisibility).toBe('personal')
        expect(rejected(old)).toMatch(/declined/i)
        const hidden = request(target.id)
        await send(hidden)
        const missing = request('missing')
        await send(missing)
        const reason = rejected(hidden)
        expect(reason).toContain('No active bot')
        expect(reason).toEqual(rejected(missing).replace('missing', target.id))
        access = 'team-read'
        await expect(change(peer, 'team')).rejects.toThrow(/完全访问/)
        access = 'full'
        await expect(change({ ...peer, agent: true }, 'team')).rejects.toThrow(/完全访问/)
        await expect(change({ kind: 'local-cli' }, 'team')).rejects.toThrow(/完全访问/)
        expect(target.teamVisibility).toBe('personal')
        await change({ kind: 'desktop' }, 'team')
        expect(target.teamVisibility).toBe('team')
        await send(old)
        expect(rejected(old)).toMatch(/declined/i)
        await change({ kind: 'desktop' }, 'personal')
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
        // Keep the same request, acknowledgement and second assistant across the reopen.
        db.close()
        db = new OrchestrationDb(file)
        const replacement = {
          ...server,
          environmentId: 'new-pair',
          pairing: 'second',
          wire: { ...server.wire, session: 'two' }
        }
        const absent = (id: string) => {
          expect(getPairedServerAsk(db, id)).toBeUndefined()
          expect(db.getMessageById(id)).toBeUndefined()
          expect(db.getBotRequest(id)).toBeUndefined()
          expect(db.getPeerMailMessage(id)).toBeUndefined()
        }
        const retry = async (link: typeof server) => {
          expect(await importPairedServerItem(runtime, db, link, old)).toEqual({ card: false })
          absent(old.messageId)
          expect(rejected(old)).toMatch(/declined/i)
          expect(db.listPendingFederationRelay(old.conversationId, 'to_home')).toEqual([])
          expect(
            db.db
              .prepare(
                "SELECT message_id FROM federation_relay_items WHERE dispatch_id=? AND direction='to_home'"
              )
              .all(old.conversationId)
          ).toEqual([{ message_id: `${old.messageId}_declined` }])
        }
        await change({ kind: 'desktop' }, 'team')
        expect(target.teamVisibility).toBe('team')
        expect(getPairedServerAccess(db, server.serverKey)?.state).toBe('allowed')
        await retry(server)
        const control = request(target.id)
        await importPairedServerItem(runtime, db, server, control)
        expect(queued(control)).toMatchObject({ bot_id: target.id, state: 'admit' })
        expect(queued(retained)).toEqual(before)
        expect(getPairedServerAccess(db, server.serverKey)?.state).toBe('allowed')
        settleRemovedPairedServerAsks(runtime, server.environmentId)
        expect(getPairedServerAccess(db, server.serverKey)).toBeNull()
        absent(control.messageId)
        await retry(replacement)
        const stale = request(target.id, old.conversationId)
        await expect(importPairedServerItem(runtime, db, replacement, stale)).rejects.toThrow(
          /belongs to another server/
        )
        absent(stale.messageId)
        const fresh = request(target.id)
        expect(await importPairedServerItem(runtime, db, replacement, fresh)).toEqual({
          card: true
        })
        expect(getPairedServerAsk(db, fresh.messageId)).toMatchObject({
          state: 'card',
          bot_id: target.id,
          environment_id: replacement.environmentId
        })
        expect(db.db.prepare('SELECT message_id FROM paired_server_asks').all()).toEqual([
          { message_id: fresh.messageId }
        ])
        return '原请求已退回，三次越权公开均被拒。重开后原任务没有再入队或重复退信，另一位助手的任务保持原样。换配对后旧会话被拒，只有新会话出现一张待批卡。'
      } finally {
        db.close()
      }
    }
  )
)

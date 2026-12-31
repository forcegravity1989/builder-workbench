import { expect, test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitestGroup } from '../../support/vitest-case'
import { visitor } from './paired-process'

test(
  ...ruleCase(
    {
      id: 'M208-16',
      title: '只读电脑逐单请求许可，断开后恢复两位助手的待办，解除配对后旧会话不再接单',
      scene:
        '同一台来访电脑给起草和校对各发一条任务，另核对同一聊天两次提问。主人保留待办，允许发送文件。',
      precondition:
        '独立进程使用临时数据库。第二次启动保留原配对，随后移除来访电脑，再以相同安装标识和新配对连接。',
      action:
        '先尝试代批，由主人只允许第一问并答复，拒绝第二问。另起配对停止监听，换进程恢复监听并重投两条消息。解除配对后分别重试旧请求、旧会话的新请求和全新会话',
      expected:
        '来访者不能代批，第二问重新询问，助手只被唤醒一次。重连仍有对应两张待办，任务与文件许可不变。移除后旧许可和待办消失，旧会话无法再投送，只有新会话重新询问。',
      conditions: ['incoming/once', 'incoming/reconnect', 'incoming/rePair'],
      scope:
        '单次授权核对审批处理器、唤醒回调及回传队列。另核对原生监听、直连收件、移除来访电脑及落盘恢复。配对标识由夹具提供，未走网络握手、桌面审批或模型执行。'
    },
    async () => {
      const run = await visitor()
      const once =
        await test.step('来访者代批被拒，主人允许一次后同一聊天下一问仍需确认', async () => {
          const check = await visitor('paired-address-check')
          const actual = JSON.parse(await check('once'))
          expect(actual).toEqual({ wakes: 1, replies: 2 })
          return actual
        })
      const old = await run('before')
      expect(JSON.parse(old)).toHaveLength(2)
      expect(await run('after', old)).toBe('"reconnected"')
      return `单次授权唤醒助手 ${once.wakes} 次，首问答复和次问拒绝共 ${once.replies} 条回传。新进程按原配对核对了两条待办和两项许可。移除配对后四次旧会话投递均被拒，只有新会话的一张待办。`
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M208-17',
      title: '主人只收到仍待处理的提醒，接单许可不代替文件许可',
      scene:
        '只读电脑请求报告。主人先拒绝任务，再在核实登录人期间处理另一条。随后允许接单，拒绝第一次回传文件，再独立授权。',
      precondition:
        '隔离的测试收件箱和原始会话，离线网关只有本人私聊和测试群。另用 Orca 双端夹具核对认领回执。',
      action:
        '核对两类提醒与过时待办，按原消息回传文件，先拒绝再授权，核对传输字节和认领回执。再让个人助手发问，按原问题回传文字和附件',
      expected:
        '本人私聊分别收到接单和文件提醒，已处理请求不再提醒。拒绝时没有可取文件，授权后回传与原消息对应，文件字节一致，认领前未报送达。个人助手的原聊天仅收到一条对应答复和一份附件。',
      conditions: ['reply/original', 'owner/self', 'files/deny', 'files/send'],
      scope:
        '登录人、来访身份和 Bot 会话由夹具提供。个人助手使用独立数据库和进程内转接，记录认领回调。直连分段取件与双端认领分别核对。没有连接真实 WeLink、外发文件、启动模型或操作设置页。'
    },
    async () => {
      // The paired runtime import alone can exceed one minute on a cold Windows worker.
      test.setTimeout(330000)
      const run = await visitor()
      expect(await run('files')).toBe('"files"')
      await verifyVitestGroup(
        'src/main/runtime/rpc/methods/orchestration/federation/paired-server-asks.test.ts',
        [
          [
            'agents on a paired server messaging an agent on this computer',
            'settles a one-way file reply on both computers: received'
          ]
        ],
        { timeoutMs: 180000 }
      )
      const original =
        await test.step('个人助手发问，主人单独批准后，原消息收到文字和附件', async () => {
          const check = await visitor('paired-address-check')
          const actual = JSON.parse(await check('original'))
          expect(actual).toEqual({ inbox: 1, claims: 1 })
          return actual
        })
      return `个人助手的原聊天收到 ${original.inbox} 条回复，认领 ${original.claims} 次，附件字节一致。本人私聊只收到两类待办，过时请求未提醒。拒绝后原路没有文件，独立授权后按原消息取回 204801 字节。双端夹具核对了目标认领和最终送达。`
    }
  )
)

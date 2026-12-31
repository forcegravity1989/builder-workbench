import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M208-01',
      title: '向配对主机发消息后，回复回到原聊天',
      scene: '甲从自己的聊天联系乙，乙从聊天回复。',
      precondition: '两端各用独立的测试收件箱，使用测试主机名区分来源。',
      action: '甲发出问题，乙回复后在甲原聊天核对收件人和消息来源',
      expected: '乙读到来自甲的消息，甲原聊天只收到一条来自乙的回复，往来对象是乙的会话。',
      conditions: ['exchange/outbound'],
      scope: '验配对消息的路由与收件记录。未走真实配对、重启或聊天窗口。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/orchestration/federation/peer-mail.test.ts',
        'agent mail between paired Orca servers',
        'returns a chat agent reply to the chat on the opening server'
      )
      return '既有检查通过，两端消息来源一致，回复正文和远端参与者均对应原聊天。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M208-02',
      title: '只读电脑发来的请求获准一次后，重复送达不会再执行一次',
      scene: '只读来访者向同事的团队助手提问。',
      precondition: '接收端已配对，团队助手尚未收到这条请求。',
      action: '向团队助手投递，核对待办，允许一次后重投同一消息',
      expected: '许可前只产生待办，许可后助手只收到一条消息。',
      conditions: ['incoming/redelivery'],
      scope: '只验只读投递、审批与收件去重，未查来访者自批、后续新请求或真实助手执行。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/orchestration/federation/paired-server-asks.test.ts',
        'agents on a paired server messaging an agent on this computer',
        'holds a team-read desktop request before waking a bot and admits it once'
      )
      return '既有检查通过，待办处理前无消息，允许一次并重投后只有一条。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M208-03',
      title: '两条来信只回复原会话，附件回执丢失也不重复认领',
      scene: '配对电脑的助手发来两条提问，本机只答第一条，再核对附件回传。',
      precondition: '文件许可已开启，两次上传分别接受和拒绝认领，首次回执均丢失。',
      action:
        '在本机按消息编号答复第一条，回到提问者查看原会话，再核对回传附件的重试通知和投递结果',
      expected:
        '提问者只收到对应回复，第二条仍待答。认领前待确认，成功时字节一致，拒绝时双方均看到失败，重试不重复认领。',
      conditions: ['exchange/inbound', 'files/failed', 'files/retry'],
      scope:
        '核对配对双方的消息和待答记录，使用临时存储并模拟附件上传与认领。未验模型、物理双机或许可窗口。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/orchestration/federation/paired-server-asks.test.ts',
        'agents on a paired server messaging an agent on this computer',
        'returns text and uploaded answers, settling file claims once even after a lost ACK'
      )
      return '本机收到两条来信。原会话只收到 docs/install.md，第一条结清而第二条仍待答。重试没有重复认领，附件内容一致，拒绝认领时两端均记失败。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M208-04',
      title: '已有接单许可时只读同事仍不能向个人助手派任务',
      scene: '团队助手与旧版未设置可见性的个人助手共存。',
      precondition: '来访设备已有接单许可，先记录不存在的目标返回值。',
      action: '对个人助手发出多种投递请求，对照不存在的目标和完全访问的结果',
      expected:
        '按标识与目标不存在时返回相同结果，其他入口拒绝，无新待办、消息或任务。完全访问能送达原助手。',
      conditions: ['target/hidden'],
      scope: '验直连处理器和文件准备拒绝。未验同名转投、实际传文件、反向连接和提醒。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/orchestration/federation/paired-server-ask-admission.test.ts',
        'paired-server ask admission and Off races',
        'keeps a legacy personal bot out of read-only deliveries and file preparation despite saved approval'
      )
      return '既有检查通过，只读投递被拒，同一助手在完全访问下收到消息。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M208-05',
      title: '收回一个团队助手后，旧审批失效且另一个助手仍能接单',
      scene: '同一来源向两个团队助手分别发出待办。',
      precondition: '两条待办同时可见，尚未保存始终允许。',
      action: '收回第一个助手后依次批准两条请求，再重新公开并处理旧请求',
      expected: '第一条不能保存许可，第二条可批准。重新公开后第一条仍无消息或执行记录。',
      conditions: ['revoke/card'],
      scope: '验待办失效和重新公开后的记录，未验重启、重新配对或传输中的文件。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/orchestration/federation/paired-server-ask-admission.test.ts',
        'paired-server ask admission and Off races',
        'invalidates a revoked ask without granting its old approval or dropping another team bot'
      )
      return '既有检查通过，旧审批没有生效，仅保留的团队助手收到请求。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M208-06',
      title: '不能借用原消息把回复改投给未参与的会话',
      scene: '已批准的对话中有人试图更换回复对象。',
      precondition: '两端已建立往来，另有未参与的会话地址。',
      action: '用无效会话和错误原消息回复，再用真实消息改投，最后正常回复',
      expected: '无效或改投回复都不入库，原参与者仍能在原会话收到正常回复。',
      conditions: ['reply/other'],
      scope: '验会话参与者限制，未验个人助手主动联系、另起请求或入群。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/orchestration/federation/paired-server-asks.test.ts',
        'agents on a paired server messaging an agent on this computer',
        'delivers a reply only to an agent that took part in its conversation'
      )
      return '既有检查通过，错误关联与改投未写入，参与者在原会话收到回复。'
    }
  )
)

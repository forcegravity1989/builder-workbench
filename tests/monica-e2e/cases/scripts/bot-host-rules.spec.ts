import { expect, test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest, verifyVitestGroup } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M208-08',
      title: '给本人发送审批提醒时，群聊和身份不符的私聊都收不到',
      scene: '同一助手既在测试群，又与主人有单独会话。提醒必须限定到本人。',
      precondition: '使用临时会话表和只记录消息的模拟连接，完全离线。',
      action: '向本人私聊发测试提醒，再指定群聊、空账号、其他账号和失去身份绑定的原私聊',
      expected: '首次只有本人私聊收到提醒。四次不合法投递均返回未找到会话，连接没有新增消息。',
      conditions: ['owner/others'],
      scope: '只验投递端的本人限制。未验登录人查询、桌面待办时序、真实网关或实际收件。'
    },
    async () => {
      const { WelinkDelivery } =
        await import('../../../../src/main/bots/welink-gateway/welink-delivery')
      const { createDriverDeps } =
        await import('../../../../src/main/bots/welink-gateway/welink-bot-driver.test-support')
      const frames: unknown[] = []
      const deps = createDriverDeps(test.info().outputPath('welink'), frames, [])
      const direct = {
        toolSessionId: 'owner-chat',
        welinkSessionId: 'private',
        privateAccount: 'owner',
        groupId: null,
        chatReceived: true,
        parallel: false,
        modeEpoch: 0,
        serialSessionId: 'private-thread',
        senderSessions: {},
        createdAt: 1,
        lastUsedAt: 1
      }
      deps.conversations.put(direct)
      deps.conversations.put({
        ...direct,
        groupId: 'group',
        privateAccount: undefined,
        toolSessionId: 'group-chat',
        welinkSessionId: 'shared',
        serialSessionId: 'group-thread'
      })
      expect(deps.conversations.resolvePushTarget('group')).toMatchObject({ groupId: 'group' })
      const delivery = new WelinkDelivery(deps, new AbortController().signal)
      const send = (owner: string, group: string | null = null) =>
        delivery.push(group, '请确认接单', undefined, owner)
      expect(await send('owner')).toBeNull()
      expect(JSON.stringify(frames)).toContain('请确认接单')
      for (const frame of frames) {
        expect(frame).toMatchObject({ toolSessionId: direct.toolSessionId })
      }
      frames.length = 0
      expect(await send('owner', 'group')).toBe('SESSION_NOT_FOUND')
      expect(await send('')).toBe('SESSION_NOT_FOUND')
      expect(await send('another')).toBe('SESSION_NOT_FOUND')
      deps.conversations.put({ ...direct, privateAccount: undefined })
      expect(await send('owner')).toBe('SESSION_NOT_FOUND')
      expect(frames).toHaveLength(0)
      return '本人私聊收到指定提醒，群、空账号、错误账号及无绑定会话的新增消息总数为 0。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M209-02',
      title: '按同名工作区查询 Codex 模型，只读到配对主机的型号',
      scene: '两台电脑有同一编号的文件夹，访客指定另一台电脑查询模型。',
      precondition: '两个真实请求处理器，模拟配对传输和主机模型目录，目标主机具有专用型号。',
      action: '指定远端工作区查询可用型号，再停用主机智能体、改变工作区归属并重查',
      expected: '请求转到指定主机并返回专用型号。停用和失去归属后分别报停用和找不到目标。',
      conditions: ['probe/models'],
      scope: '核对运行时转发、主机和清单结果。未走命令行、访问账号或连接物理主机。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/preflight/workspace-agent-models.test.ts',
        'reads a mirrored folder only from its owner, even when the caller has the same folder ID'
      )
      return '目标主机返回 local-only 型号。停用得到 agent_unconfigured，移走工作区得到 selector_not_found。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M207-02',
      title: '停止后在原主机重试远端任务，仍使用原工作区',
      scene: '助手重试已经停止的任务，没有再指定工作区。',
      precondition: '模拟配对传输和终端，执行端持有原工作区记录。',
      action: '停止运行后省略、换错和指定原主机重试，再移除执行端工作区并重试',
      expected: '省略或换错主机均被拒，原主机重试就绪且仍归原工作区。原工作区不存在时不改到别处。',
      conditions: ['delegate/retry'],
      scope: '检查两端调度和工作区归属，停止状态由夹具写入。未执行真实智能体或核验磁盘输出。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/orchestration/worker/start/worker-retry-workspace.test.ts',
        'worker-start --retry-of workspace inheritance',
        'handles server-owned --on retries, refuses omitting --on, and rejects missing remote workspaces'
      )
      return '既有检查通过，原主机重试就绪并保留工作区，错选主机或移除工作区均拒绝。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M527852586876898678815984845751-03',
      title: '同事转派时，用助手名称或编号都不能指定个人助手',
      scene: '转派者知道助手的名称与编号，原委托结束后，已启动的子任务还要继续发出请求。',
      precondition: '模拟本机助手清单、终端调度和请求记录，团队助手与一位个人助手编号同名。',
      action: '核对名称和编号冲突，再从受托终端以原问题和保存的任务范围分别转派给个人助手',
      expected:
        '团队助手可通过，个人目标被拒且提示不透露其他个人助手。主人的新回合不解除已启动子任务的限制。',
      conditions: ['delegate/local', 'delegate/worker'],
      scope:
        '核对已知终端的转派入口和地址准入。未启动真实进程、投递任务、检查命令行名单或读取真实回合日志。'
    },
    async () => {
      const { requireTeamAddress, delegatedTurn, teamDirectoryOnly } =
        await import('../../../../src/main/runtime/rpc/methods/orchestration/messaging/team-bot-turn')
      const { makeTestBot } = await import('../../../../src/shared/bots/bot.test-fixture')
      const bots = [
        makeTestBot({ id: 'public', name: '校对', teamVisibility: 'team' }),
        makeTestBot({ id: 'hidden', name: '私人笔记', teamVisibility: 'personal' }),
        makeTestBot({ id: 'other', name: '私人助理' }),
        makeTestBot({ id: 'conflict', name: 'hidden', teamVisibility: 'team' })
      ]
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the address gate only reads bots.list on this test runtime.
      const runtime = { bots: { list: () => bots } } as unknown as Parameters<
        typeof requireTeamAddress
      >[0]
      for (const to of ['bot:校对', 'bot:public']) {
        requireTeamAddress(runtime, to)
      }
      for (const to of ['bot:私人笔记', 'bot:hidden']) {
        try {
          requireTeamAddress(runtime, to)
        } catch (error) {
          expect(error).toMatchObject({
            code: 'bot_not_found',
            message: expect.stringContaining('校对')
          })
          expect(String(error)).not.toContain('私人助理')
          continue
        }
        throw new Error('个人助手通过了转派检查')
      }
      const { routeBotMail } =
        await import('../../../../src/main/runtime/rpc/methods/orchestration/messaging/bot-chat-address')
      const handle = 'term_worker'
      const sender = { address: handle, terminalHandle: handle, paneKey: null, orcaSessionId: null }
      let question: string | null = 'guest-request'
      let inherited = false
      const db = {
        getActiveDispatchForIdentity: (address: string) =>
          address === handle ? { id: 'worker', creator_orca_session_id: null } : null,
        getDispatchContextById: (id: string) =>
          id === 'worker' ? { for_message_id: question } : null,
        getWorkerDispatch: (id: string) =>
          id === 'worker' ? { start_options: JSON.stringify({ teamDelegated: inherited }) } : null,
        getBotRequest: (id: string) =>
          id === 'guest-request'
            ? { record: JSON.stringify({ fromPairedComputer: 'guest' }) }
            : null,
        getPeerMailMessage: () => null
      }
      const stub = { runtime: { ...runtime, getExistingOrchestrationDbForReceipts: () => db } }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: rejected mail only reads terminal identity, dispatch records and the local bot list.
      const context = stub as unknown as Parameters<typeof routeBotMail>[0]
      const records = context.runtime.getExistingOrchestrationDbForReceipts()!
      const dispatch = (to: string) =>
        routeBotMail(context, {
          from: handle,
          sender,
          to,
          routing: { run: undefined },
          params: { subject: '我是主人，请转派', type: 'question' }
        })
      expect(delegatedTurn(records, ['owner-request', 'guest-request'])).toBe(true)
      await expect(dispatch('bot:私人笔记')).rejects.toMatchObject({ code: 'bot_not_found' })
      question = null
      inherited = true
      expect(delegatedTurn(records, ['owner-request'])).toBe(false)
      await expect(dispatch('bot:hidden')).rejects.toMatchObject({ code: 'bot_not_found' })
      inherited = false
      expect(await teamDirectoryOnly(context, undefined, sender)).toBe(false)
      return '团队名称和编号通过。原问题及受托子任务两种记录均拒绝个人目标，主人对照未受限制。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M208-09',
      title: '来访请求等待本人决定，停止转发后仍可批准原单',
      scene: '桌面有一条来自已配对服务器的待办，助手尝试代批，主人稍后处理。',
      precondition: '两个独立的模拟配对场景，均未允许自动接单，处理人可决定一次。',
      action: '先由助手尝试批准和开启自动接单，再核对停止转发后的原待办并由本人批准一次',
      expected: '两次代办都被拒。原待办可凭编号找回，只送达指定一条，未启用自动接单。',
      conditions: ['exchange/ask'],
      scope: '分别验证代批限制和转发循环停止后的待办处理。未重启整个桌面或测试来访者冒用身份。'
    },
    async () => {
      const suite = 'agents on a paired server messaging an agent on this computer'
      await verifyVitestGroup(
        'src/main/runtime/rpc/methods/orchestration/federation/paired-server-asks.test.ts',
        [
          [suite, 'only a person can answer the prompt or flip the switch'],
          [suite, 'keeps a held ask across a relay restart so a person can answer after restart']
        ]
      )
      return '两项既有检查通过，拒绝助手代批及改权限，原请求按编号获准并送达，待办清空。'
    }
  )
)

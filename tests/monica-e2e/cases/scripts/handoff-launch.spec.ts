import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitestGroup } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M094-01',
      title: '交接给聊天或终端时，中文引导保留原英文记录',
      scene: '把一段英文讨论交给副本里的 Claude，自己继续留在原工作树。',
      precondition: '来源为 Codex 英文对话，目标可用聊天或终端启动。',
      action: '分别后台启动聊天和终端，核对交接内容，并让启动先失败再成功',
      expected: '启动指向副本且不自动切换。中文说明后保留两行英文原文，未启动成功时返回失败。',
      conditions: ['language/launch'],
      related: { M095: ['background/request'] },
      scope: '核对交接内容和启动参数，模拟两种启动回执。跨机送达、页面焦点和通知另验。'
    },
    async () => {
      await verifyVitestGroup(
        'src/renderer/src/lib/agent-session/launch/continuation/launch-agent-session-continuation.test.ts',
        [
          [
            'launchAgentSessionContinuation prompt delivery',
            'submits a Claude native chat but keeps a draft for its declined-chat terminal fallback'
          ],
          [
            'launchAgentSessionContinuation prompt delivery',
            'leaves a Claude handoff planned as a terminal as a draft'
          ]
        ]
      )
      return '两条路径收到相同的中文引导与英文原文，均要求后台打开副本，失败和成功回执区分正确。'
    }
  )
)

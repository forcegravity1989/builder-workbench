import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitestGroup } from '../../support/vitest-case'

const file = 'src/main/claude/structured/launch/claude-structured-message-options.test.ts'
const suite = 'dispatchClaudeMessage mail-notice option handling'

test(
  ...ruleCase(
    {
      id: 'M234-01',
      title: '换模型时网关拒绝单令牌探测仍能发送，未知模型则保留错误',
      scene: 'Claude 会话已完成一轮，下一条通知要求改用不同的模型。',
      precondition: '模拟 Claude 控制请求，两份会话分别遇到单令牌低于下限和未知模型错误。',
      action: '带新模型继续推送会话通知，比较接受结果、模型设置和发送次数',
      expected: '探测低于下限时按新模型发出第二条消息。未知模型时保留原错误，不改设置或追加消息。',
      conditions: ['send/switch', 'send/error'],
      scope: '复用会话适配器的通知消息测试，未验选择界面、真实网关、普通聊天或执行会话。'
    },
    async () => {
      await verifyVitestGroup(file, [
        [
          suite,
          'applies the late-discovered gateway fallback only for the token budget (admitted)'
        ],
        [suite, 'applies the late-discovered gateway fallback only for the token budget (rejected)']
      ])
      return '已有检查通过，令牌下限错误时仍应用新模型并发出第二条消息。未知模型时拒绝原因保留 Unknown model ID，仍只发出原来的一条消息。'
    }
  )
)

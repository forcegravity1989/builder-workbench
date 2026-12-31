import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M235-01',
      title: '后台任务状态不明或仍在运行时拒绝 /clear，记录为已停止后允许清空',
      scene: '主聊天已空闲，用户想清空对话，但后台任务可能还未停止。',
      precondition:
        '隔离会话已有一条用户消息和一项后台任务。模拟查询失败后，依次把后台记录设为未结束、停止结果不明和已停止。',
      action: '依次在查询失败、任务未结束、停止结果未知和已停止时提交 /clear，核对消息与清空结果',
      expected: '前三次均拒绝清空且原消息仍在。记录为已停止后清空成功，当前对话上下文重置。',
      conditions: [
        'clearWhenSettled/queryError',
        'clearWhenSettled/open',
        'clearWhenSettled/unknown',
        'clearWhenSettled/settled'
      ],
      scope: '核对会话服务的命令结果和消息读回。未验聊天界面、运行栏重试、真实进程或仅余空标记。'
    },
    async () => {
      await verifyVitest(
        'src/main/native-chat/agent-session-wire/operations/structured-conversation-command-admission.test.ts',
        'blocks /clear on unsettled worker dispatches, dispatch query errors, and live-fence active child work even at-rest, while preserving messages and admitting once settled'
      )
      return '原有检查通过，查询失败、任务未结束和停止结果未知时均保留原消息，记录为已停止后清空完成且当前上下文已重置。'
    }
  )
)

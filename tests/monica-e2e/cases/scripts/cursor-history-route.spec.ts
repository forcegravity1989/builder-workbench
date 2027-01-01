import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M118-02',
      title: 'Cursor 终端保留原目录和会话号，聊天只回到所属对话',
      scene: '同一历史列表里既有 Cursor 终端，也有原生聊天。',
      precondition: '终端目录含空格，聊天有最近的一轮问答，列表还包含一条已遗忘的聊天和远端对照。',
      action: '从主机历史生成继续入口，对比本机终端命令与聊天目标',
      expected:
        '终端命令进入原目录并带原会话号，聊天只保留所属工作区、会话和旧问答，不生成终端命令。',
      conditions: ['resume/routing'],
      scope: '只核对主机生成的历史入口，未实际重新登录、重启或追问。'
    },
    async () => {
      await verifyVitest(
        'src/main/ai-vault/structured-sessions/structured-session-ownership.test.ts',
        'lists a Cursor ACP session only as its owning chat, previewed from the last turn'
      )
      return '终端命令保留含空格的目录与原编号，聊天预览中有旧问答且只关联原工作区和聊天。'
    }
  )
)

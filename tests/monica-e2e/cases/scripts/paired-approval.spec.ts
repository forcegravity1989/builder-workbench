import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M208-11',
      title: '只读成员不能向普通会话和终端发消息，也不能自己批准请求',
      scene: '只读成员尝试给普通会话发消息、向终端输入或批准请求。',
      precondition: '同一台主机的权限规则分别接收只读和完全访问两种身份。',
      action: '对照两种身份的会话发送、终端输入和审批权限',
      expected: '主机的权限规则拦截只读成员的三类操作，完全访问的成员可以通过检查。',
      conditions: ['incoming/normal'],
      scope: '仅核对主机权限规则。未连设备，不证明主人允许一次后只执行一条任务。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/server/runtime-rpc-team-read-policy.test.ts',
        'team-read RPC policy',
        'denies each blocked action at its core entry'
      )
      return '只读成员的会话发送、终端输入和审批均被拒绝，完全访问的成员通过了相同检查。'
    }
  )
)

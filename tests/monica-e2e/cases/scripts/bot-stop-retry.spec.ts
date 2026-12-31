import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M235-02',
      title: '助手停止失败后仍保留任务和终端，重试确认退出后才结清',
      scene: '用户从运行栏停止助手，但终端未退出，或停止请求没有得到可靠答复。',
      precondition: '隔离运行记录含终端任务和结构化任务，模拟停止报错、未能结束进程和确认退出。',
      action: '请求停止并重试，对照确认退出前后的任务状态与终端归属',
      expected: '未能确认时任务仍未结清，原终端仍归该任务。确认退出或停止成功后才结清。',
      conditions: ['retryStop'],
      scope: '复用运行服务的状态和资源检查。未点击真实运行栏，未停止真实进程，重启后是否消失另验。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/orchestration/dock/worker-dock-stale-recovery.test.ts',
        'retains stop_unknown visibility, terminal ownership, and /clear blocking when close throws, ptyKilled is false, or structured stop fails, and settles only once exit or kill is proven'
      )
      return '已有检查通过，关闭报错和未能结束进程时保留任务与终端，重试后仍须确认退出或停止成功才结清。'
    }
  )
)

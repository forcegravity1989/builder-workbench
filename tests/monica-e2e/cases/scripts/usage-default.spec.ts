import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M020-01',
      title: '推广版首次启用使用统计，用户随后关闭就保持关闭',
      scene: '新用户和升级前关闭统计的用户，首次迁移后还能保留自己的选择吗？',
      precondition: '准备未迁移的新配置，以及升级前已关闭或已开启统计的旧配置。',
      action: '对每份配置应用推广版默认设置，关闭统计后再次应用同一规则',
      expected: '首次均开启统计并标记已迁移，安装标识不变。主动关闭后再次应用仍为关闭。',
      conditions: ['consent/fresh', 'consent/upgrade'],
      scope: '只核对内存中的偏好迁移。未验应用重启、停止采集和发送、管理策略或服务端接收。'
    },
    async () => {
      await verifyVitest(
        'src/main/workbench/reporting/usage-transport.test.ts',
        'enables a new or upgraded profile once and respects later opt-out'
      )
      return '原有检查通过，新旧配置首次均开启统计并保留安装标识，主动关闭后再次迁移未重新开启。'
    }
  )
)

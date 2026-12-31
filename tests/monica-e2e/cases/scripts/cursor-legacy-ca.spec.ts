import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M117-02',
      title: '升级 Windows 上的 Cursor 配置时保留小写的系统证书变量和原值',
      scene: '用户已用小写变量关闭系统证书，升级时会被默认值覆盖吗？',
      precondition: 'Windows 上的 Cursor 旧配置只有 node_use_system_ca=0，尚未应用默认设置。',
      action: '将旧配置交给 Windows 迁移规则，检查返回的变量名、值和迁移标记',
      expected: '环境中仍只有 node_use_system_ca=0，没有新增大写同名变量，迁移已标记完成。',
      conditions: ['ca/legacy'],
      scope: '只核对配置迁移结果。未启动 Cursor，未验重启、企业证书链或聊天回复。'
    },
    async () => {
      await verifyVitest(
        'src/shared/agent-launch/choices/cursor-system-ca-default-env.test.ts',
        'migrateCursorSystemCaDefaultEnv',
        'keeps an existing spelling of the same name instead of adding a duplicate'
      )
      return '原有检查通过，确认保留小写变量和原值，未添加重复项，并标记迁移完成。'
    }
  )
)

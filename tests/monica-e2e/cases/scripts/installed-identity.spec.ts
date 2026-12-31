import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M236-01',
      title: '只修正指向本安装的旧 Orca 快捷方式标识，保留其他安装和自定义标识',
      scene: '打包版 Monica 启动时核对开始菜单和固定到任务栏的快捷方式。',
      precondition: '模拟 Electron 读取两个指向本安装的旧链接，再分别换成不同目标和自定义标识。',
      action: '核对 Monica 的配置位置和两次更新请求，再用不同目标、自定义标识和原生 Orca 作对照',
      expected:
        'Monica 单独选择 workbench 配置目录，只更新两个符合条件的链接。对照项无写入，Orca 不读取这些链接。',
      conditions: ['shortcuts'],
      scope: '仅核对启动策略调用和参数，不读写实际系统快捷方式，不证明图标和启动参数在磁盘上未变。'
    },
    async () => {
      await verifyVitest(
        'src/main/startup/configure-process.test.ts',
        'keeps packaged Monica settings separate and only repairs its own old Orca shortcut IDs'
      )
      return '原有检查确认两处旧链接均按原目标请求更新，另一安装和自定义标识写入次数为零，Orca 不读取 Monica 链接。'
    }
  )
)

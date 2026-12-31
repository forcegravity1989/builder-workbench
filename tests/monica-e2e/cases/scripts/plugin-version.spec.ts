import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M004-01',
      title: '插件要求较高版本时，市场和已安装插件都按实际内核判断兼容性',
      scene: '产品版号较低，内核正好达到插件要求。',
      precondition: '模拟产品 1.0.0、内核 2.0.0，插件要求内核至少 2.0.0。',
      action: '初始化插件服务，对照市场和已安装插件收到的版本并计算兼容性',
      expected: '产品版本单独判断不满足，两个入口均收到内核 2.0.0 并满足要求。',
      conditions: ['plugin'],
      scope: '复用主进程初始化和兼容性检查，未实际下载、安装或激活插件。'
    },
    async () => {
      await verifyVitest(
        'src/main/startup/plugin-startup/main-process-plugins.test.ts',
        'gates both marketplace and installed plugins against Orca when the product version is too old'
      )
      return '已有检查通过。产品 1.0.0 未达要求，市场和已安装插件均使用 2.0.0，满足要求。'
    }
  )
)

import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M156-01',
      title: 'Windows 更新选择 Monica 发布仓和对应处理器的正式清单',
      scene: '后台和主动检查共用的更新源必须指向 Monica，安装包按当前处理器选择。',
      precondition:
        '切换为 Monica 产品身份并重新加载更新模块，模拟 Windows x64、ARM64，不请求外部服务。',
      action: '按版本标签生成下载地址，核对两种处理器的默认清单与下载通道',
      expected:
        '下载地址为 Monica 发布仓且带有选定版本。x64 使用 latest.yml，ARM64 使用 latest-arm64.yml。',
      conditions: ['release/source'],
      scope:
        '仅核对产品配置生成的正式下载地址、默认清单和下载通道。未触发菜单或后台提醒，未确认线上最新版本、安装、重启或配置保留。'
    },
    async () => {
      await verifyVitest(
        'src/main/updater/updater-generic-feed-options.test.ts',
        'Windows bridge updater feed and readiness',
        'selects matching Windows feeds by product and CPU and leaves dev, macOS, and Linux unchanged'
      )
      return 'Monica 生成自身仓的 v1.4.306 下载地址，两种处理器分别选择 latest 和 latest-arm64 清单。'
    }
  )
)

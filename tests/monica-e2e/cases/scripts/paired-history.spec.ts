import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M212-01',
      title: '只清理已移除主机的会话归属记录，有旧共享档案时暂缓清理',
      scene: '历史会话来自两台主机，当前配对清单只剩其中一台。哪些会话可以清理？',
      precondition:
        '临时配置中保留一台配对主机，模拟两台主机的会话记录。分别准备无旧档案、空旧档案和内容损坏的旧档案。',
      action: '读取配对清单并执行会话清理，对比三种配置下保留的会话归属',
      expected:
        '没有旧档案时只保留仍在配对清单中的会话归属记录。有旧档案时，即使记录为空或损坏，也保留两台主机的会话归属记录。',
      conditions: ['history/known', 'history/unknown'],
      scope:
        '核对启动时的清单判断和会话清理规则。未实际移除配对、重启应用或检查双机连接、布局与转发。'
    },
    async () => {
      await verifyVitest(
        'src/main/startup/cloud-startup/monica-paired-startup.test.ts',
        '配对主机查询不等待云登录，有旧共享记录时暂缓清理历史'
      )
      return '没有旧档案时只保留仍在清单中的会话归属记录。旧档案为空或损坏时，清单完整性未知，两台主机的会话归属记录都保留。'
    }
  )
)

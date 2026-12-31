import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M118-01',
      title: '刷新 Cursor 用量时切到另一个账号，原账号的迟到读数被丢弃',
      scene: '甲的用量请求尚未完成，当前登录已换成乙。',
      precondition: '甲的已用比例为 80%，暂缓下一次用量响应。',
      action: '读出甲的用量，再刷新一次，切到乙后才返回甲的结果',
      expected: '首次能读到 80%。切换后仍是已登录状态，当前、每周和每月用量均不沿用甲的结果。',
      conditions: ['account/refresh', 'account/switch'],
      scope: '检查用量服务返回的状态。未检查界面、乙的真实套餐或刷新期间退出登录。'
    },
    async () => {
      await verifyVitest(
        'src/main/rate-limits/service-cursor-usage.test.ts',
        'Cursor account ownership across usage refreshes',
        'discards account A readings when Cursor changes to B during the request'
      )
      return '已有检查读到甲的 80%。切到乙后当前和每周读数为空，月用量不存在，仍有登录。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M119-01',
      title: 'Codex 托管目录过深，保护设置只写入托管副本',
      scene: '启动前要给过长的托管路径加上保护，不能改用户自己的配置。',
      precondition: '临时用户目录已指定模型，另有一份路径超长的托管目录。',
      action: '连续两次同步同一份配置，逐字比较原件和托管副本',
      expected: '副本保留原模型，关闭守护进程自动启动且不重复写入。用户原件不变。',
      conditions: ['guard/user'],
      scope: '只验证两处配置的实际文件内容。未启动 Codex，未观察短路径还原。'
    },
    async () => {
      await verifyVitest(
        'src/main/codex/codex-daemon-socket-path-guard.test.ts',
        'syncSystemConfigIntoManagedCodexHome daemon guard',
        'turns daemon auto-start off in a long managed home without touching ~/.codex'
      )
      return '原有文件检查通过。托管副本增加一个保护设置，第二次同步未再变化，原件与最初内容逐字相同。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M020-02',
      title: '连续上报使用统计，工件发布仍使用自己的凭据',
      scene: '同一台电脑先报用量，再分享网页，重建连接后再次上报。',
      precondition: '临时目录没有已登记凭据，用隔离的服务响应区分两次登记。',
      action: '依次上报、分享和重新上报，对照发送路径与使用的凭据',
      expected: '两类请求分别登记。再次上报使用首次统计凭据，不使用分享凭据。',
      conditions: ['transport/routes'],
      scope: '核对客户端请求。没有向真实服务发送数据，未核对发布额度或开关重启。'
    },
    async () => {
      await verifyVitest(
        'src/main/artifacts/self-hosted-share-service.test.ts',
        'createShareService',
        'enrolls and persists distinct credentials for telemetry and sharing'
      )
      return '已有检查发现统计与分享使用不同接口和凭据，重建服务后沿用原统计凭据。'
    }
  )
)

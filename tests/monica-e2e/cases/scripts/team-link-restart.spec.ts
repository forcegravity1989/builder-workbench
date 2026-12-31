import { networkInterfaces } from 'node:os'
import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M084-05',
      title: '团队链接未使用就重启，原地址保留，撤销后不再对外监听',
      scene: '同事还没来得及连接，主机已经重启。',
      precondition: '只在断开外部网络的专用测试机上，建立临时只读团队链接。',
      action: '重启服务，对照仅本机设置与正常设置，撤销团队链接后再启动',
      expected:
        '首次连接记录为空。正常模式恢复原地址并监听，强制仅本机时不对外开放。撤销后找不到旧地址并恢复仅本机。',
      conditions: ['first/restart'],
      scope: '实际启动临时服务并读回链接和监听状态。未连接同事电脑、读取群目录或核对远程权限。'
    },
    async () => {
      test.skip(process.env.MONICA_E2E_OFFLINE_LINK !== '1', '仅在专用虚拟机断网后启用')
      const interfaces = Object.values(networkInterfaces()).flat()
      if (!interfaces.length || interfaces.some((address) => !address?.internal)) {
        throw new Error('测试会短暂监听网络地址，请先断开专用测试机全部外部网络')
      }

      await verifyVitest(
        'src/main/runtime/rpc/server/pairing/loopback-pinned-pairing-offer.test.ts',
        'keeps a team link reachable before first use across restart until revoked'
      )
      return '旧链接未使用时重启后地址一致，监听范围遵循启动设置，撤销后原地址和对外监听都已清除。'
    }
  )
)

import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test as base } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { verifyRuntimeListener } from '../../support/loopback'
import { withLocalDesktop, type LocalDesktop } from '../../support/local-desktop'

const test = base.extend<{ shell: LocalDesktop }>({
  shell: async ({ browserName }, provideFixture, info) => {
    expect(browserName).toBe('chromium')
    test.skip(process.platform !== 'win32', '使用 Windows 系统安全存储')
    await withLocalDesktop(info, provideFixture)
  },
  workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
})

// Never put a pairing URL in screenshots or traces. Create only the prerequisite in the renderer.
test.use({ trace: 'off' })
test(
  'M084-01 · 只生成本机链接，重启后仍能从本机连接且未向局域网开放',
  {
    annotation: [
      ...pointNotes('M084', ['local']),
      {
        type: '场景',
        description: '在空白授权列表生成仅本机链接，退出后重启，在打开共享设置前核对原端口。'
      },
      { type: '环境', description: '本机重启' },
      {
        type: '前提',
        description: 'Windows 一次性配置，按日常桌面规则决定监听范围。没有其他授权或指定监听地址。'
      },
      {
        type: '范围',
        description:
          '核对新进程的授权、实际监听地址和本机连接。未测复制、撤销、跨机登录或团队链接。'
      }
    ]
  },
  async ({ shell }, info) => {
    const first = shell.page
    await verifyRuntimeListener(shell.userDataDir, shell.pid)
    const original = await first.evaluate(async () => {
      const api = window.api.mobile
      if ((await api.listRuntimeAccessGrants()).grants.length) {
        throw new Error('授权列表非空')
      }
      const offer = await api.getRuntimePairingUrl({
        name: '本机访问测试',
        address: '127.0.0.1',
        reach: 'this-computer',
        rotate: true
      })
      if (!offer.available) {
        throw new Error('未生成本机链接')
      }
      const endpoint = new URL(offer.endpoint)
      if (endpoint.hostname !== '127.0.0.1') {
        throw new Error('链接地址不指向本机')
      }
      const { grants } = await api.listRuntimeAccessGrants()
      if (grants.length !== 1 || grants[0].deviceId !== offer.deviceId || grants[0].lastSeenAt) {
        throw new Error('未找到唯一的未用授权')
      }
      return { id: offer.deviceId, created: grants[0].createdAt, port: Number(endpoint.port) }
    })
    const page = await shell.restart()
    const proof = await evidence(page, info)
    try {
      await proof.check(
        '重启后先检查本机链接，再查看授权列表',
        '只有原来的一条未用授权。新进程的原配对端口只监听本机，并能从本机连通。',
        page.getByRole('heading', { name: /我分享出去的链接|Shared links/i }).locator('../..'),
        async () => {
          const status = await verifyRuntimeListener(shell.userDataDir, shell.pid, original.port)
          const unchanged = await page.evaluate(async ({ id, created }) => {
            const { grants } = await window.api.mobile.listRuntimeAccessGrants()
            return (
              grants.length === 1 &&
              grants[0].deviceId === id &&
              grants[0].createdAt === created &&
              !grants[0].lastSeenAt
            )
          }, original)
          expect(unchanged).toBe(true)
          await page.evaluate(() => {
            const s = window.__store!.getState()
            s.openSettingsTarget({ pane: 'servers', repoId: null })
            s.openSettingsPage()
          })
          await page.getByRole('button', { name: /^(管理|Manage)$/ }).click()
          const list = page
            .getByRole('heading', { name: /我分享出去的链接|Shared links/i })
            .locator('../..')
          await list.getByRole('button', { name: /^(链接|Links)$/ }).click()
          await expect(list.getByText('本机访问测试', { exact: true })).toBeVisible()
          await expect(list.getByRole('button', { name: /^(撤销 |Revoke )/ })).toHaveCount(1)
          return `${status}。仍仅一条授权，编号和创建时间均未变。`
        }
      )
    } finally {
      await proof.close()
    }
  }
)

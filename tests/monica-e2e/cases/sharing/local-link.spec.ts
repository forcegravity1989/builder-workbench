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

async function createUnusedLink(shell: LocalDesktop) {
  const first = shell.page
  await verifyRuntimeListener(shell.userDataDir, shell.pid)
  return first.evaluate(async () => {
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
    return {
      id: offer.deviceId,
      expiresAt: offer.expiresAt,
      created: grants[0].createdAt,
      port: Number(endpoint.port)
    }
  })
}

async function openLinks(page: LocalDesktop['page'], empty: boolean) {
  await page.evaluate(() => {
    const s = window.__store!.getState()
    s.openSettingsTarget({ pane: 'servers', repoId: null })
    s.openSettingsPage()
  })
  await page.getByRole('button', { name: empty ? /^(共享|Share)$/ : /^(管理|Manage)$/ }).click()
  const list = page
    .getByRole('heading', { name: /我分享出去的链接|Shared links/i })
    .locator('../..')
  await list.getByRole('button', { name: /^(链接|Links)$/ }).click()
  return list
}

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
    const original = await createUnusedLink(shell)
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
          const list = await openLinks(page, false)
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

const revoke = '在原链接行撤销本机访问'
const recheck = '重新打开应用，查看链接并查找原地址'

// The independent clipboard journey needs a dedicated machine. Revocation must also
// be testable without overwriting a user's clipboard or disclosing a pairing URL.
test(
  'M084-02 · 撤销本机链接后重启，原链接消失且不能再取回',
  {
    annotation: [
      ...pointNotes('M084', { 'invalid/revoked': [revoke, recheck] }),
      {
        type: '场景',
        description: '在「共享此电脑」的链接列表撤销一条尚未使用的本机链接，退出后重开。'
      },
      { type: '环境', description: '本机重启' },
      { type: '前提', description: 'Windows 隔离配置中只有一条可取回地址的测试链接。' },
      {
        type: '范围',
        description: '只验撤销及重启后的结果。未读写剪贴板，未验自然到期或团队链接。'
      }
    ]
  },
  async ({ shell }, info) => {
    const { id } = await createUnusedLink(shell)
    const first = shell.page
    const list = await openLinks(first, false)
    const proof = await evidence(first, info)
    try {
      await proof.check(
        revoke,
        '原链接可取回。撤销后列表为空，撤销记录属于这条链接。',
        list,
        async () => {
          await expect(list.getByText('本机访问测试', { exact: true })).toBeVisible()
          await expect(
            list.getByRole('button', { name: /^复制 .+ 的链接$|^Copy link for / })
          ).toBeEnabled()
          expect(
            await first.evaluate(
              async (deviceId) =>
                Boolean((await window.api.mobile.getRuntimeAccessLinkUrl({ deviceId })).pairingUrl),
              id
            )
          ).toBe(true)
          await list.getByRole('button', { name: /^(撤销 |Revoke )/ }).click()
          await expect(
            list.getByText(/尚无共享服务器访问权限|No shared server access yet/)
          ).toBeVisible({ timeout: 20000 })
          await expect
            .poll(
              () =>
                first.evaluate(
                  async () => (await window.api.mobile.listRuntimeAccessGrants()).grants.length
                ),
              { timeout: 20000, message: '界面显示为空后，主机授权列表也应为空' }
            )
            .toBe(0)
          // The audit writer appends asynchronously. Check the original grant independently.
          await expect
            .poll(
              () =>
                first.evaluate(async (deviceId) => {
                  const { entries } = await window.api.mobile.listRuntimeAccessAudit()
                  return entries.some(
                    (entry) =>
                      entry.deviceId === deviceId &&
                      entry.method === 'access.revoke' &&
                      entry.result === 'allowed'
                  )
                }, id),
              { timeout: 30000, message: '主机应记录原编号的撤销成功事件' }
            )
            .toBe(true)
          return '撤销前能取回本机链接，撤销记录与原编号一致，列表已空。'
        },
        ['M084/invalid/revoked']
      )
    } finally {
      await proof.close()
    }
    const next = await shell.restart()
    const after = await evidence(next, info)
    try {
      const target = next
        .getByRole('heading', { name: /我分享出去的链接|Shared links/i })
        .locator('../..')
      await after.check(
        recheck,
        '原链接未恢复，列表无复制按钮，原编号也取不到地址。',
        target,
        async () => {
          await assertGone(shell, id)
          return '重启后仍无链接和复制按钮，按原编号也无法取回地址。'
        },
        ['M084/invalid/revoked']
      )
    } finally {
      await after.close()
    }
  }
)

async function assertGone(shell: LocalDesktop, id: string) {
  const next = shell.page
  await verifyRuntimeListener(shell.userDataDir, shell.pid)
  expect(
    await next.evaluate(async (deviceId) => {
      const api = window.api.mobile
      return (
        (await api.listRuntimeAccessGrants()).grants.length === 0 &&
        (await api.getRuntimeAccessLinkUrl({ deviceId })).pairingUrl === null
      )
    }, id)
  ).toBe(true)
  const links = await openLinks(next, true)
  await expect(links.getByText(/尚无共享服务器访问权限|No shared server access yet/)).toBeVisible()
  await expect(links.getByRole('button', { name: /^复制 .+ 的链接$|^Copy link for / })).toHaveCount(
    0
  )
}

const expiryTest = test.extend<{ expiryEnabled: void }>({
  expiryEnabled: [
    async ({ browserName }, use) => {
      test.skip(
        browserName !== 'chromium' || process.env.MONICA_E2E_EXPIRY !== '1',
        '仅显式启用自然到期时运行'
      )
      await use()
    },
    { auto: true }
  ]
})
const valid = '打开链接列表，核对测试链接和到期时间'
const expired = '无人使用满一小时后重启，再查原链接'
expiryTest(
  'M084-03 · 普通链接一小时无人使用，重启后不能再复制',
  {
    annotation: [
      ...pointNotes('M084', { 'invalid/expired': [valid, expired] }),
      { type: '场景', description: '生成一条仅本机的普通链接，保持未使用，不撤销，过期后重启。' },
      { type: '环境', description: '自然到期' },
      { type: '前提', description: 'Windows 隔离配置，电脑保持唤醒，预计 65 分钟。' },
      {
        type: '范围',
        description: '核对复制按钮和按编号取回的结果，不读写剪贴板，不验长期团队链接。'
      }
    ]
  },
  async ({ shell }, info) => {
    info.setTimeout(70 * 60000)
    const first = shell.page
    const { id, expiresAt, created } = await createUnusedLink(shell)
    if (!expiresAt) {
      throw new Error('普通链接缺少到期时间')
    }
    const list = await openLinks(first, false)
    const before = await evidence(first, info)
    try {
      await before.check(
        valid,
        '普通链接可供复制，未用有效期为一小时。',
        list,
        async () => {
          expect(Math.abs(expiresAt - created - 3600000)).toBeLessThan(1000)
          expect(expiresAt).toBeGreaterThan(Date.now())
          await expect(
            list.getByRole('button', { name: /^复制 .+ 的链接$|^Copy link for / })
          ).toBeEnabled()
          expect(
            await first.evaluate(
              async (deviceId) =>
                Boolean((await window.api.mobile.getRuntimeAccessLinkUrl({ deviceId })).pairingUrl),
              id
            )
          ).toBe(true)
          return `原链接可取回，有效期为 ${Math.round((expiresAt - created) / 60000)} 分钟。`
        },
        ['M084/invalid/expired']
      )
    } finally {
      await before.close()
    }
    await new Promise((resolve) => setTimeout(resolve, expiresAt - Date.now() - 30000))
    const stillUnused = await first.evaluate(async (deviceId) => {
      const api = window.api.mobile
      const grant = (await api.listRuntimeAccessGrants()).grants.find(
        (g) => g.deviceId === deviceId
      )
      return Boolean(
        grant && !grant.lastSeenAt && (await api.getRuntimeAccessLinkUrl({ deviceId })).pairingUrl
      )
    }, id)
    expect(Date.now(), '需要在到期前复查，请保持电脑唤醒').toBeLessThan(expiresAt)
    expect(stillUnused, '到期前 30 秒仍能取回未使用的原链接').toBe(true)
    await new Promise((resolve) => setTimeout(resolve, expiresAt - Date.now() + 1500))
    expect(Date.now()).toBeGreaterThan(expiresAt)
    const next = await shell.restart()
    const after = await evidence(next, info)
    try {
      await after.check(
        expired,
        '原行和复制按钮消失，原编号取不到地址。',
        next.getByRole('heading', { name: /我分享出去的链接|Shared links/i }).locator('../..'),
        async () => {
          await assertGone(shell, id)
          return '到期后原行消失，按原编号无法取回链接。'
        },
        ['M084/invalid/expired']
      )
    } finally {
      await after.close()
    }
  }
)

import type { Page } from '@playwright/test'
import { selectPairedRuntimeEnvironment } from '../../../e2e/app-fixtures/paired-client-runtime-environment'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { withLocalDesktop, type LocalDesktop } from '../../support/local-desktop'
import { verifyRuntimeListener } from '../../support/loopback'
import { pointNotes } from '../../support/point-notes'
import { projectTest } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'

const hostName = '研发协作组共享工作区只读访问演示专用长名称主机'
const first = '首次进入只读主机的工作区'
const narrow = '收起说明后缩窄窗口，悬停在截断的主机名上'
const restart = '重启访客应用，再进入原主机的同一工作区'
const reopen = '点击底栏只读标识回看说明'

type Pair = { host: LocalDesktop; guest: LocalDesktop }
const test = projectTest.extend<{ pair: Pair }>({
  pair: async ({ browserName }, provideFixture, info) => {
    test.skip(
      process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
      '需显式选择 Windows 本机双进程用例'
    )
    expect(browserName).toBe('chromium')
    await withLocalDesktop(info, async (host) => {
      await withLocalDesktop(info, async (guest) => {
        info.setTimeout(240000)
        expect(host.pid).not.toBe(guest.pid)
        expect(host.userDataDir === guest.userDataDir).toBe(false)
        await verifyRuntimeListener(host.userDataDir, host.pid)
        await verifyRuntimeListener(guest.userDataDir, guest.pid)
        await provideFixture({ host, guest })
      })
    })
  },
  workbenchPage: async ({ pair }, provideFixture) => provideFixture(pair.guest.page)
})

async function prepare({ host, guest }: Pair, project: string) {
  const repoName = await host.page.evaluate(async (path) => {
    if ((await window.api.mobile.listRuntimeAccessGrants()).grants.length) {
      throw new Error('主机已有授权')
    }
    const result = await window.api.repos.add({ path })
    if ('error' in result) {
      throw new Error('未能接入临时项目')
    }
    // Read-only peers receive only team projects. Verify the host actually saved that scope.
    await window.api.repos.update({
      repoId: result.repo.id,
      updates: { projectVisibility: 'team' }
    })
    const repo = (await window.api.repos.list()).find((r) => r.id === result.repo.id)
    if (repo?.projectVisibility !== 'team') {
      throw new Error('测试主机没有保存团队项目')
    }
    return repo.displayName
  }, project)
  expect(
    await guest.page.evaluate(async () => (await window.api.runtimeEnvironments.list()).length)
  ).toBe(0)
  const offer = await host.page.evaluate(async () => {
    const link = await window.api.mobile.getRuntimePairingUrl({
      address: '127.0.0.1',
      reach: 'this-computer',
      accessMode: 'team-read',
      name: '只读访客测试',
      rotate: true
    })
    if (!link.available || new URL(link.endpoint).hostname !== '127.0.0.1') {
      throw new Error('未取得仅本机可用的链接')
    }
    const { grants } = await window.api.mobile.listRuntimeAccessGrants()
    if (
      grants.length !== 1 ||
      grants[0].deviceId !== link.deviceId ||
      grants[0].accessMode !== 'team-read'
    ) {
      throw new Error('原始授权不是唯一只读链接')
    }
    return {
      deviceId: link.deviceId,
      port: Number(new URL(link.endpoint).port),
      pairingUrl: link.pairingUrl
    }
  })
  await verifyRuntimeListener(host.userDataDir, host.pid, offer.port)
  const environmentId = await selectPairedRuntimeEnvironment(guest.page, {
    name: hostName,
    pairingUrl: offer.pairingUrl,
    reusedProfile: false
  }).catch(() => {
    throw new Error('访客未能完成本机只读配对')
  })
  return { environmentId, repoName, deviceId: offer.deviceId, port: offer.port }
}

type Target = Awaited<ReturnType<typeof prepare>>

async function enter({ host, guest }: Pair, target: Target) {
  const { environmentId, repoName, deviceId, port } = target
  const page = guest.page
  await handleStatusNotice(page)
  await verifyRuntimeListener(host.userDataDir, host.pid, port)
  await verifyRuntimeListener(guest.userDataDir, guest.pid)
  await expect
    .poll(() =>
      host.page.evaluate(async (id) => {
        const { grants } = await window.api.mobile.listRuntimeAccessGrants()
        return (
          grants.length === 1 &&
          grants[0].deviceId === id &&
          grants[0].connected &&
          grants[0].accessMode === 'team-read'
        )
      }, deviceId)
    )
    .toBe(true)
  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ environmentId, repoName }) => {
            const store = window.__store!
            await store
              .getState()
              .fetchRepos({ runtimeEnvironmentId: environmentId, throwOnError: true })
            const repo = store
              .getState()
              .repos.find(
                (r) =>
                  r.executionHostId === `runtime:${encodeURIComponent(environmentId)}` &&
                  r.displayName === repoName
              )
            if (!repo) {
              return false
            }
            await store.getState().fetchWorktrees(repo.id)
            return store.getState().worktreesByRepo[repo.id]?.some((w) => w.isMainWorktree)
          },
          { environmentId, repoName }
        ),
      { timeout: 20000 }
    )
    .toBe(true)
  const tree = await page.evaluate(
    ({ environmentId, repoName }) => {
      const state = window.__store!.getState()
      const owner = `runtime:${encodeURIComponent(environmentId)}` as const
      const repo = state.repos.find(
        (r) => r.executionHostId === owner && r.displayName === repoName
      )
      const main = repo && state.worktreesByRepo[repo.id]?.find((w) => w.isMainWorktree)
      if (!main) {
        throw new Error('找不到主机端测试项目的主工作树')
      }
      state.setActiveView('terminal')
      state.setActiveWorktree(main.id, owner)
      return main.id
    },
    { environmentId, repoName }
  )
  await expect(label(page)).toBeVisible({ timeout: 35000 })
  await expect(label(page).locator('span')).toHaveText(hostName)
  await expect(label(page).getByRole('button')).toHaveText(/^(只读|Read-only)$/)
  expect(
    await page.evaluate(
      async ({ environmentId, deviceId, port, hostName, tree }) => {
        const api = window.api.runtimeEnvironments
        const list = await api.list()
        const s = (await api.getStatusSnapshots()).find(
          (row) => row.environmentId === environmentId
        )
        return (
          list.length === 1 &&
          list[0].id === environmentId &&
          list[0].name === hostName &&
          list[0].endpoints.length > 0 &&
          list[0].endpoints.every(({ endpoint }) => {
            const url = new URL(endpoint)
            return url.hostname === '127.0.0.1' && Number(url.port) === port
          }) &&
          s?.verification === 'verified' &&
          s.transport === 'ready' &&
          s.status?.pairedDeviceId === deviceId &&
          s.status.accessMode === 'team-read' &&
          window.__store!.getState().activeWorktreeId === tree
        )
      },
      { environmentId, deviceId, port, hostName, tree }
    )
  ).toBe(true)
  return tree
}

const label = (page: Page) => page.locator('[data-workbench-read-only-host]')
const explanation = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: /共享工作区|shared workspaces/i })

async function readExplanation(page: Page) {
  const dialog = explanation(page)
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText(
    /查看共享工作区、文件和会话|view shared workspaces, files and sessions/i
  )
  await expect(dialog).toContainText(
    /无法编辑文件、创建工作区或向主机发送输入|does not allow editing files, creating workspaces, or sending input to the host/i
  )
  await expect(dialog).toContainText(
    /主机持有人.*共享此主机.*授予完全访问|host owner for full access in Share this host/i
  )
  return (await dialog.innerText()).replace(/\s+/g, ' ')
}

test.use({ trace: 'off' })
test(
  'M089-01 · 初次进入只读工作区自动说明，缩窄窗口仍可辨认权限，重启后按需回看',
  {
    annotation: [
      ...pointNotes('M089', {
        'explain/first': first,
        'status/narrow': narrow,
        'explain/restart': restart,
        'explain/reopen': reopen
      }),
      {
        type: '场景',
        description: '访客首次进入远端工作区，收起说明，缩窄窗口，重启后再点只读标识。'
      },
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          'Windows 两份独立临时配置。仅本机只读链接，主机已接入团队项目，访客未看过说明。'
      },
      {
        type: '范围',
        description:
          '只验本机配对的只读说明和标识。悬停核对原生提示标题，未验系统浮窗像素、物理双机、团队身份、切换主机或在线改权。'
      }
    ]
  },
  async ({ pair, projects, workbenchPage: page }, info) => {
    const target = await prepare(pair, projects.A)
    const proof = await evidence(page, info)
    let original = ''
    try {
      await proof.check(
        first,
        '底栏显示该主机和只读标识，自动说明可查看内容、禁止操作及申请完全访问的方法。',
        explanation(page),
        async () => {
          original = await enter(pair, target)
          return `两端确认同一只读授权，首次自动显示说明。${await readExplanation(page)}`
        },
        ['M089/explain/first']
      )
      await proof.check(
        narrow,
        '长主机名截断，悬停标题是原主机全名，旁边只读标识完整可见。',
        label(page),
        async () => {
          await page.keyboard.press('Escape')
          await expect(explanation(page)).toBeHidden()
          const width = await page.evaluate(() => innerWidth)
          await page.setViewportSize({ width: Math.min(800, width - 100), height: 720 })
          const name = label(page).locator('span')
          await name.hover()
          await expect(name).toHaveAttribute('title', hostName)
          expect(
            await name.evaluate(
              (e) =>
                e.clientWidth > 0 &&
                e.scrollWidth > e.clientWidth &&
                getComputedStyle(e).textOverflow === 'ellipsis'
            )
          ).toBe(true)
          const button = label(page).getByRole('button')
          await expect(button).toBeInViewport({ ratio: 1 })
          await expect(button).toHaveText(/^(只读|Read-only)$/)
          expect(await button.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
          const now = await page.evaluate(() => innerWidth)
          expect(now).toBeLessThan(width)
          return `窗口从 ${width} 缩至 ${now} 像素，主机名截断，悬停标题为「${await name.getAttribute('title')}」，权限「${await button.innerText()}」未截断。`
        },
        ['M089/status/narrow']
      )
    } finally {
      await proof.close()
    }
    const before = pair.guest.pid
    const next = await pair.guest.restart()
    const after = await evidence(next, info)
    try {
      await after.check(
        restart,
        '同配置新进程恢复同一主机和工作区，只读标识出现后说明保持收起。',
        label(next),
        async () => {
          const existing = await next.evaluate(async () =>
            (await window.api.runtimeEnvironments.list()).map((e) => e.id)
          )
          expect(existing.length === 1 && existing[0] === target.environmentId).toBe(true)
          const env = await selectPairedRuntimeEnvironment(next, {
            name: hostName,
            pairingUrl: '',
            reusedProfile: true
          })
          expect(env === target.environmentId).toBe(true)
          expect((await enter(pair, target)) === original).toBe(true)
          await next.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
              )
          )
          await expect(label(next).getByRole('button')).toHaveAttribute('aria-expanded', 'false')
          await expect(explanation(next)).toBeHidden()
          return `访客进程从 ${before} 变为 ${pair.guest.pid}，原主机、授权和工作树一致，只读标识处于收起状态。`
        },
        ['M089/explain/restart']
      )
      await after.check(
        reopen,
        '再次显示只读限制及向主机持有人申请完全访问的方法。',
        explanation(next),
        async () => {
          await label(next).getByRole('button').click()
          return await readExplanation(next)
        },
        ['M089/explain/reopen']
      )
    } finally {
      await after.close()
    }
  }
)

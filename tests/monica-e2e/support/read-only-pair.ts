import type { Page } from '@playwright/test'
import { selectPairedRuntimeEnvironment } from '../../e2e/app-fixtures/paired-client-runtime-environment'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { withLocalDesktop, type LocalDesktop } from './local-desktop'
import { verifyRuntimeListener } from './loopback'
import { projectTest } from './project-links'
import { handleStatusNotice } from './status-notice'

export const hostName = '研发协作组共享工作区只读访问演示专用长名称主机'
export type Pair = { host: LocalDesktop; guest: LocalDesktop }
export const test = projectTest.extend<{
  pair: Pair
  desktopBins: { host: string; guest: string } | undefined
}>({
  desktopBins: undefined,
  pair: async (
    { browserName, desktopBins, registerPostElectronShutdownCleanup },
    provideFixture,
    info
  ) => {
    // Keep project cleanup outside both desktops even when a test requests pair before projects.
    void registerPostElectronShutdownCleanup
    test.skip(
      process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
      '需显式选择 Windows 本机双进程用例'
    )
    expect(browserName).toBe('chromium')
    await withLocalDesktop(
      info,
      async (host) => {
        await withLocalDesktop(
          info,
          async (guest) => {
            info.setTimeout(240000)
            expect(host.pid).not.toBe(guest.pid)
            expect(host.userDataDir === guest.userDataDir).toBe(false)
            await verifyRuntimeListener(host.userDataDir, host.pid)
            await verifyRuntimeListener(guest.userDataDir, guest.pid)
            await provideFixture({ host, guest })
          },
          desktopBins?.guest,
          info.tags.includes('@headful')
        )
      },
      desktopBins?.host
    )
  },
  workbenchPage: async ({ pair }, provideFixture) => provideFixture(pair.guest.page)
})

export async function prepare(
  { host, guest }: Pair,
  project: string,
  teamBinding?: { teamGroupId: string; memberId: string },
  onIssued?: (id: string) => void
) {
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
  const offer = await host.page.evaluate(async (binding) => {
    const link = await window.api.mobile.getRuntimePairingUrl({
      address: '127.0.0.1',
      reach: 'this-computer',
      accessMode: 'team-read',
      teamBinding: binding,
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
  }, teamBinding)
  onIssued?.(offer.deviceId)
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

export type Target = Awaited<ReturnType<typeof prepare>>

export async function enter({ host, guest }: Pair, target: Target, parentDeviceId?: string) {
  const { environmentId, repoName, deviceId, port } = target
  const page = guest.page
  await handleStatusNotice(page)
  await verifyRuntimeListener(host.userDataDir, host.pid, port)
  await verifyRuntimeListener(guest.userDataDir, guest.pid)
  await expect
    .poll(() =>
      host.page.evaluate(
        async ({ id, parent }) => {
          const { grants } = await window.api.mobile.listRuntimeAccessGrants()
          const member = grants.find((g) => g.deviceId === id)
          return (
            (parent
              ? grants.some(
                  (g) => g.deviceId === parent && !g.parentDeviceId && g.accessMode === 'team-read'
                )
              : grants.length === 1) &&
            member?.parentDeviceId === parent &&
            member?.connected === true &&
            member.accessMode === 'team-read'
          )
        },
        { id: deviceId, parent: parentDeviceId }
      )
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

export const label = (page: Page) => page.locator('[data-workbench-read-only-host]')
export const explanation = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: /共享工作区|shared workspaces/i })

export async function readExplanation(page: Page) {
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

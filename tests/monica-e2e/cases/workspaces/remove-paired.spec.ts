import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { git } from '../../support/version-projects'

const name = '校对手册'
const owner = '手册协作机'
const open = '在侧栏打开协作机上校对手册的移除确认框'
const replace = '保留确认框，由协作机撤下并重新登记原目录'
const reopen = '取消旧确认，从协作机项目菜单重新选择移除'
const remove = '确认只移除协作机上的校对手册'

async function register(page: Page, path: string) {
  return page.evaluate(
    async ({ path, name }) => {
      const result = await window.api.repos.add({ path, displayName: name })
      if ('error' in result || result.repo.displayName !== name) {
        throw new Error('未能登记同名项目')
      }
      const { id, addedAt } = result.repo
      return { id, addedAt, path: result.repo.path }
    },
    { path, name }
  )
}

async function registrations(page: Page) {
  return page.evaluate(async () =>
    (await window.api.repos.list())
      .filter((r) => (r.executionHostId ?? 'local') === 'local')
      .map(({ id, addedAt, path }) => ({ id, addedAt, path }))
  )
}

function prepareFiles(dir: string, owner: string) {
  writeFileSync(join(dir, 'tracked.txt'), owner, { flag: 'wx' })
  git(dir, 'add', '--force', '--', 'tracked.txt')
  git(dir, 'commit', '-m', 'Seed tracked document')
  writeFileSync(join(dir, 'owner.txt'), owner, { flag: 'wx' })
}

function files(dir: string) {
  return {
    head: git(dir, 'rev-parse', 'HEAD'),
    status: git(dir, 'status', '--porcelain', '--', 'tracked.txt', 'owner.txt'),
    tracked: readFileSync(join(dir, 'tracked.txt'), 'utf8'),
    marker: readFileSync(join(dir, 'owner.txt'), 'utf8')
  }
}

test.use({ trace: 'off' })
test(
  'M141-01 · 同名项目重新登记后旧确认失效，再次确认只移除协作机登记并保留两端文件',
  {
    annotation: [
      ...pointNotes('M141', {
        'remove/stale': [open, replace],
        'remove/selected': [reopen, remove]
      }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '访客从项目菜单移除配对主机上的登记，期间持有人重登同一路径。' },
      {
        type: '前提',
        description:
          '两端各有一个名为校对手册的临时仓库，都含已提交和未提交的文件，内容不同，回环全权限配对。'
      },
      {
        type: '范围',
        description: '核对两端主进程登记、文件与 Git 提交。未验物理双机、SSH 或确认发出后的竞态。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const page = pair.guest.page
    const host = pair.host.page
    prepareFiles(projects.A, 'guest')
    prepareFiles(projects.B, 'host')
    const before = [files(projects.A), files(projects.B)]
    const local = await register(page, projects.A)
    const remote = await register(host, projects.B)
    expect(remote.id).not.toBe(local.id)
    await selectMain(host, name, null)
    const connection = await fullDesktopPair(pair, owner)
    try {
      const environment = await connection.connect(false)
      await selectMain(page, name, environment)
      await selectMain(page, name, null)
      await page.evaluate(() => {
        const state = window.__store!.getState()
        state.setGroupBy('repo')
        state.setVisibleWorkspaceHostIds(null)
      })
      const sidebar = page.locator('[data-worktree-sidebar-container]')
      const header = (id: string) => sidebar.locator(`[data-repo-header-id="${id}"][aria-expanded]`)
      const dialog = page.getByRole('dialog').filter({ hasText: name })
      const confirm = dialog.getByRole('button', { name: /^(移除|Remove)$/i })
      const verify = async (target: typeof remote | null) => {
        await expect.poll(() => registrations(host)).toEqual(target ? [target] : [])
        expect(await registrations(page)).toEqual([local])
        expect([files(projects.A), files(projects.B)]).toEqual(before)
      }
      const ask = async (target: typeof remote) => {
        await expect(header(local.id)).toContainText(name)
        const title = header(target.id)
        await expect(title).toContainText(name)
        await title.hover()
        await title
          .locator('xpath=ancestor::*[@data-worktree-virtual-row][1]')
          .locator('[data-repo-header-actions-menu-trigger]')
          .click()
        await page.getByRole('menuitem', { name: /^(删除项目|移除项目|Remove Project)$/i }).click()
        await expect(dialog).toContainText(owner)
        await expect(dialog).toContainText(target.path)
        await expect(dialog).not.toContainText(local.path)
        await expect(confirm).toBeEnabled()
        await verify(target)
        return '确认框显示校对手册、手册协作机和对应目录，两端登记都还在。'
      }
      const proof = await evidence(page, info)
      try {
        const stale = ['M141/remove/stale']
        const selected = ['M141/remove/selected']
        let current = remote
        await proof.check(
          open,
          '确认框指向协作机及其目录，移除可用。',
          dialog,
          () => ask(remote),
          stale
        )
        await proof.check(
          replace,
          '访客读到新登记后，旧确认框停用移除，两端文件和新登记仍在。',
          dialog,
          async () => {
            await host.evaluate(async ({ id, path, addedAt }) => {
              await window.api.repos.removeForHost({
                repoId: id,
                hostId: 'local',
                expected: { path, addedAt }
              })
            }, remote)
            current = await register(host, projects.B)
            expect(current.path).toBe(remote.path)
            expect(current.addedAt).not.toBe(remote.addedAt)
            await page.evaluate(async (runtimeEnvironmentId) => {
              await window
                .__store!.getState()
                .fetchRepos({ runtimeEnvironmentId, throwOnError: true })
            }, environment)
            await expect
              .poll(() =>
                page.evaluate(
                  ({ id, addedAt, environment }) =>
                    window
                      .__store!.getState()
                      .repos.some(
                        (r) =>
                          r.id === id &&
                          r.addedAt === addedAt &&
                          r.executionHostId === `runtime:${encodeURIComponent(environment)}`
                      ),
                  { ...current, environment }
                )
              )
              .toBe(true)
            await expect(confirm).toBeVisible()
            await expect(confirm).toBeDisabled()
            await verify(current)
            return '协作机原目录已重新登记，访客读到新登记时间，旧移除按钮已禁用。'
          },
          stale
        )
        await proof.check(
          reopen,
          '重新打开后指向协作机的当前登记，可以移除。',
          dialog,
          async () => {
            await dialog.getByRole('button', { name: /^(取消|Cancel)$/i }).click()
            await expect(dialog).toBeHidden()
            await selectMain(page, name, environment)
            await selectMain(page, name, null)
            return ask(current)
          },
          selected
        )
        await proof.check(
          remove,
          '协作机登记消失，访客仍有原登记，两端文件和提交均未变化。',
          sidebar,
          async () => {
            await confirm.click()
            await expect(dialog).toBeHidden()
            await expect(header(current.id)).toHaveCount(0)
            await expect(header(local.id)).toBeInViewport()
            await verify(null)
            return '协作机剩余 0 项，访客原登记保留，两端已提交文件、未提交文件、Git 状态和提交均未改变。'
          },
          selected
        )
      } finally {
        await proof.close()
      }
    } finally {
      await connection.revoke()
    }
  }
)

import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { git } from '../../support/version-projects'

const hostName = '资料协作机'
const project = 'shared-manual'
const control = 'other-manual'
const status = '在全部项目下按状态查看两台主机'
const split = '只选手册项目并拆分主机'
const single = '仅看资料协作机，合并显示后再恢复全部主机'
async function register(page: Page, source: string, name: string, remote: boolean) {
  const folder = join(dirname(source), remote ? 'peer' : 'local', name)
  execFileSync('git', ['clone', '--no-hardlinks', source, folder], {
    windowsHide: true,
    stdio: 'pipe'
  })
  git(folder, 'remote', 'set-url', 'origin', `http://127.0.0.1:1/team/${name}.git`)
  return page.evaluate(
    async ({ folder, remote }) => {
      const r = await window.api.repos.add({ path: folder })
      if ('error' in r) {
        throw new Error('未接入隔离仓库')
      }
      if (remote) {
        await window.api.repos.update({ repoId: r.repo.id, updates: { projectVisibility: 'team' } })
      }
      return r.repo.id
    },
    { folder, remote }
  )
}
test.use({ trace: 'off' })
test(
  'M041-05 · 按状态合并两端项目，再拆分主机和恢复筛选',
  {
    tag: '@headful',
    annotation: [
      ...pointNotes('M041', {
        'merge/status': status,
        'merge/split': split,
        'merge/single': single
      }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '两端同一状态各有两项，按项目筛选后拆分、合并再恢复所有主机。' },
      {
        type: '前提',
        description: '回环全权限配对，两个临时项目各有本机和协作机副本，只登记主树。'
      },
      {
        type: '范围',
        description: '核对工作区状态标题、主机分段、项目筛选和卡片归属，未验证物理双机或活动记录。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const page = pair.guest.page
    const names = [project, control]
    const ids: string[] = []
    for (const name of names) {
      const source = name === project ? projects.A : projects.B
      ids.push(
        await register(page, source, name, false),
        await register(pair.host.page, source, name, true)
      )
      await selectMain(pair.host.page, name, null)
    }
    expect(new Set(ids).size).toBe(4)
    const connection = await fullDesktopPair(pair, hostName)
    try {
      const environment = await connection.connect(false)
      const remote = `runtime:${encodeURIComponent(environment)}`
      const trees: string[] = []
      for (const name of names) {
        trees.push(await selectMain(page, name, null), await selectMain(page, name, environment))
      }
      expect(new Set(trees).size).toBe(4)
      const sidebar = page.locator('[data-worktree-sidebar-container]')
      const options = page.getByRole('button', { name: /^(工作区选项|Workspace options)/i })
      const menu = page.getByRole('menu').filter({ hasText: /分组依据|Group by/i })
      const merge = menu.getByRole('menuitemcheckbox', {
        name: /合并显示多个主机|Merge workspaces across hosts/i
      })
      const close = async () => {
        await page.keyboard.press('Escape')
        if (await menu.isVisible()) {
          await page.keyboard.press('Escape')
        }
        await expect(menu).toBeHidden()
      }
      async function submenu(label: RegExp) {
        await options.click()
        await menu
          .getByRole('menuitem')
          .filter({ has: page.getByText(label) })
          .focus()
        await page.keyboard.press('ArrowRight')
      }
      async function merged(value: boolean) {
        await options.click()
        await expect(merge).toBeChecked({ checked: !value })
        await merge.click()
        if (await menu.isVisible()) {
          await close()
        }
        await expect
          .poll(() =>
            page.evaluate(
              async () => (await window.api.settings.get()).workbenchMergeWorkspaceHosts
            )
          )
          .toBe(value)
      }
      async function verify(expected: string[], separate: boolean, one: boolean) {
        const want = expected.slice().sort()
        await expect
          .poll(() =>
            sidebar
              .locator('[role=option][data-worktree-id]')
              .evaluateAll((rows) => rows.map((el) => el.getAttribute('data-worktree-id')).sort())
          )
          .toEqual(want)
        const snapshot = await page.evaluate(() => {
          const s = window.__store!.getState()
          return {
            scope: s.visibleWorkspaceHostIds,
            projects: [...s.filterRepoIds].sort(),
            group: s.groupBy
          }
        })
        expect(snapshot).toEqual({
          scope: one ? [remote] : null,
          projects: expected.length === 4 ? [] : ids.slice(0, 2).sort(),
          group: 'workspace-status'
        })
        const headers = sidebar.locator(
          '[data-worktree-sticky-header] [data-workspace-status-drop-target]'
        )
        for (let i = 0; i < (separate ? 2 : 1); i++) {
          await expect(headers.nth(i)).toBeVisible()
          await expect(headers.nth(i)).toContainText(/\S/)
        }
        const sections = await sidebar.evaluate((el) => {
          let host: string | null = null,
            group: string | null = null
          const cards = []
          for (const row of el.querySelectorAll(
            '[data-host-header-drag-id],[data-worktree-sticky-header] [data-workspace-status-drop-target],[role=option][data-worktree-id]'
          )) {
            if (row.hasAttribute('data-host-header-drag-id')) {
              host = row.getAttribute('data-host-header-drag-id')
              group = null
            } else if (row.hasAttribute('data-workspace-status-drop-target')) {
              group = row.getAttribute('data-workspace-status')
            } else {
              cards.push({ id: row.getAttribute('data-worktree-id'), host, group })
            }
          }
          return cards
        })
        expect(new Set(sections.map((s) => s.group)).size).toBe(1)
        expect(sections[0].group).toBeTruthy()
        for (const row of sections) {
          expect(row.host).toBe(separate ? (row.id === trees[0] ? 'local' : remote) : null)
        }
        await expect(sidebar.locator('[data-host-header-drag-id]')).toHaveCount(separate ? 2 : 0)
        await expect(
          sidebar.locator('[data-worktree-sticky-header] [data-workspace-status-drop-target]')
        ).toHaveCount(separate ? 2 : 1)
        return `同一状态下 ${sections.length} 张卡片，按主机分段 ${separate ? '开启' : '关闭'}，主机范围 ${one ? '资料协作机' : '全部'}`
      }
      const proof = await evidence(page, info)
      try {
        await proof.check(
          status,
          '合并默认开启，四个主工作区同属一个状态分组。',
          sidebar,
          async () => {
            await page.evaluate(() => {
              const s = window.__store!.getState()
              s.setVisibleWorkspaceHostIds(null)
            })
            await options.click()
            await menu
              .locator('[data-slot=toggle-group-item]')
              .filter({ hasText: /^(状态|Status)$/i })
              .click()
            await expect
              .poll(() => page.evaluate(() => window.__store!.getState().groupBy))
              .toBe('workspace-status')
            await expect(merge).toBeChecked()
            await close()
            return verify(trees, false, false)
          },
          ['M041/merge/status']
        )
        await proof.check(
          split,
          '手册项目分成两段，每段各一张所属主机的卡片，无对照项目。',
          sidebar,
          async () => {
            await submenu(/^(项目|Projects)$/i)
            const popup = page
              .getByRole('menu')
              .filter({ has: page.getByRole('button', { name: /^(清除|Clear)$/i }) })
            await popup.getByText(project, { exact: true }).click()
            await close()
            await merged(false)
            return verify(trees.slice(0, 2), true, false)
          },
          ['M041/merge/split']
        )
        await proof.check(
          single,
          '只看协作机时合并仍只有一张，恢复所有主机后出现两张，均为原项目。',
          sidebar,
          async () => {
            const host = async (label: string | RegExp) => {
              await submenu(/^(主机|Hosts)$/i)
              const box = page
                .getByRole('menuitemcheckbox')
                .filter({ has: page.getByText(label, { exact: true }) })
              await box.click()
              await expect(box).toBeChecked()
              await close()
            }
            await host(hostName)
            await expect
              .poll(() =>
                page.evaluate(() => {
                  const s = window.__store!.getState()
                  return [s.visibleWorkspaceHostIds, [...s.filterRepoIds].sort()]
                })
              )
              .toEqual([[remote], ids.slice(0, 2).sort()])
            await expect(sidebar.locator('[role=option][data-worktree-id]')).toHaveCount(1)
            await expect(sidebar.locator('[role=option][data-worktree-id]')).toHaveAttribute(
              'data-worktree-id',
              trees[1]
            )
            await merged(true)
            const first = await verify([trees[1]], false, true)
            await host(/^(所有主机|All hosts)$/i)
            return `${first}。${await verify(trees.slice(0, 2), false, false)}`
          },
          ['M041/merge/single']
        )
      } finally {
        await proof.close()
      }
    } finally {
      await connection.revoke()
    }
  }
)

import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { git } from '../../support/version-projects'

const host = '资料协作机'
const shared = 'shared-manual'
const other = 'other-manual'
const select = '工作区选项中只选合并的 shared-manual'
const limit = '只看资料协作机的工作区'
const remove = '点选中项目旁的移除按钮，保留主机筛选'
const restore = '恢复所有主机，核对两边的手册项目'
const compare = '在工作区选项查看两个 other-manual 的来源'
const localOnly = '单选本机的 other-manual'
const remoteOnly = '清除本机选择，改选资料协作机的 other-manual'

async function register(page: Page, source: string, name: string, side: 'local' | 'peer') {
  const folder = join(dirname(source), side, name)
  git(dirname(source), 'clone', '--no-hardlinks', source, folder)
  const owner = name === shared ? 'team' : side
  git(folder, 'remote', 'set-url', 'origin', `http://127.0.0.1:1/${owner}/${name}.git`)
  return page.evaluate(async (path) => {
    const result = await window.api.repos.add({ path })
    if ('error' in result) {
      throw new Error('未能登记手册项目')
    }
    const repoId = result.repo.id
    await window.api.repos.update({ repoId, updates: { projectVisibility: 'team' } })
    return repoId
  }, folder)
}

test.use({ trace: 'off' })
test(
  'M038-04 · 只看协作机时移除项目筛选，两端工作区都恢复，同名异仓可各自单选',
  {
    tag: '@headful',
    annotation: [
      ...pointNotes('M038', {
        'scope/workspaceClear': [select, limit, remove, restore],
        'scope/workspaceNames': [compare, localOnly, remoteOnly]
      }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '从工作区选项移除跨主机项目，再按来源筛选同名项目。' },
      {
        type: '前提',
        description:
          '回环配对的两端各有两个项目。shared-manual 指向同一仓，other-manual 的远端地址不同。'
      },
      {
        type: '范围',
        description: '逐项核对项目候选、选中来源和工作树卡片。未验活动中心、群切换、物理双机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const page = pair.guest.page
    const a = await register(page, projects.A, shared, 'local')
    const b = await register(pair.host.page, projects.A, shared, 'peer')
    const c = await register(page, projects.B, other, 'local')
    const d = await register(pair.host.page, projects.B, other, 'peer')
    expect(new Set([a, b, c, d]).size).toBe(4)
    await selectMain(pair.host.page, shared, null)
    await selectMain(pair.host.page, other, null)
    const connection = await fullDesktopPair(pair, host)
    try {
      const env = await connection.connect(false)
      const trees = new Map([
        [a, await selectMain(page, shared, null)],
        [b, await selectMain(page, shared, env)],
        [c, await selectMain(page, other, null)],
        [d, await selectMain(page, other, env)]
      ])
      expect(new Set(trees.values()).size).toBe(4)
      await page.evaluate(() => {
        const state = window.__store!.getState()
        state.setGroupBy('repo')
        state.setVisibleWorkspaceHostIds(null)
      })
      const sidebar = page.locator('[data-worktree-sidebar-container]')
      const rows = sidebar.locator('[role=option][data-worktree-id]')
      const menu = page.getByRole('menu').filter({ hasText: /分组依据|Group by/i })
      const clear = page.getByRole('button', { name: /^(清除|Clear)$/i })
      const popup = page.getByRole('menu').filter({ has: clear })
      const choices = popup.getByRole('option').filter({ hasText: other })
      const open = async (label: RegExp) => {
        await page.getByRole('button', { name: /^(工作区选项|Workspace options)/i }).click()
        await menu
          .getByRole('menuitem')
          .filter({ has: page.getByText(label) })
          .focus()
        await page.keyboard.press('ArrowRight')
      }
      const openProjects = () => open(/^(项目|Projects)$/i)
      const close = async () => {
        await page.keyboard.press('Escape')
        if (await menu.isVisible()) {
          await page.keyboard.press('Escape')
        }
        await expect(menu).toBeHidden()
      }
      const changeHost = async (label: string | RegExp) => {
        await open(/^(主机|Hosts)$/i)
        const box = page.getByRole('menuitemcheckbox').filter({
          has: page.getByText(label, { exact: true })
        })
        await box.click()
        await expect(box).toBeChecked()
        await close()
      }
      const check = async (selected: string[], oneHost: boolean, visible: string[]) => {
        await expect
          .poll(() =>
            page.evaluate(() => {
              const state = window.__store!.getState()
              return { ids: [...state.filterRepoIds].sort(), hosts: state.visibleWorkspaceHostIds }
            })
          )
          .toEqual({
            ids: [...selected].sort(),
            hosts: oneHost ? [`runtime:${encodeURIComponent(env)}`] : null
          })
        await expect(rows).toHaveCount(visible.length)
        const labels = new Map([
          [a, '本机同仓'],
          [b, '协作机同仓'],
          [c, '本机异仓'],
          [d, '协作机异仓']
        ])
        for (const id of visible) {
          await expect(
            rows.and(page.locator(`[data-worktree-id=${JSON.stringify(trees.get(id))}]`))
          ).toBeInViewport()
        }
        return `显示 ${await rows.count()} 张卡片，分别为${visible.map((id) => labels.get(id)).join('、')}。`
      }
      const proof = await evidence(page, info)
      const clearKeys = ['M038/scope/workspaceClear']
      const nameKeys = ['M038/scope/workspaceNames']
      try {
        await proof.check(
          select,
          '从四张卡片中只留下两端同仓主树，选中项目计一个。',
          sidebar,
          async () => {
            await check([], false, [a, b, c, d])
            await openProjects()
            await popup.getByText(shared, { exact: true }).click()
            await expect(popup.getByText('· 1', { exact: true })).toBeVisible()
            await close()
            return check([a, b], false, [a, b])
          },
          clearKeys
        )
        await proof.check(
          limit,
          '只有协作机的 shared-manual，项目仍包含两端来源。',
          sidebar,
          async () => {
            await changeHost(host)
            return check([a, b], true, [b])
          },
          clearKeys
        )
        await proof.check(
          remove,
          '项目选择已清空，协作机两张卡片都出现，本机仍不显示。',
          sidebar,
          async () => {
            await openProjects()
            await popup.getByRole('button', { name: /shared-manual/ }).click()
            await expect(popup.getByRole('button', { name: /^(清除|Clear)$/i })).toBeDisabled()
            await close()
            return check([], true, [b, d])
          },
          clearKeys
        )
        await proof.check(
          restore,
          '没有残留项目选择，两端四张卡片都回来。',
          sidebar,
          async () => {
            await changeHost(/^(所有主机|All hosts)$/i)
            return check([], false, [a, b, c, d])
          },
          clearKeys
        )
        await proof.check(
          compare,
          '两个同名候选分别标出本机和资料协作机。',
          popup,
          async () => {
            await openProjects()
            await expect(choices).toHaveCount(2)
            await expect(choices.filter({ hasText: '本机' })).toBeVisible()
            await expect(choices.filter({ hasText: host })).toBeVisible()
            return (await choices.allInnerTexts()).join('、')
          },
          nameKeys
        )
        await proof.check(
          localOnly,
          '仅显示本机的 other-manual。',
          sidebar,
          async () => {
            await choices.filter({ hasText: '本机' }).click()
            await close()
            return check([c], false, [c])
          },
          nameKeys
        )
        await proof.check(
          remoteOnly,
          '仅显示协作机的 other-manual。',
          sidebar,
          async () => {
            await openProjects()
            await popup.getByRole('button', { name: /^(清除|Clear)$/i }).click()
            await expect(choices).toHaveCount(2)
            await choices.filter({ hasText: host }).click()
            await close()
            return check([d], false, [d])
          },
          nameKeys
        )
      } finally {
        await proof.close()
      }
    } finally {
      await connection.revoke()
    }
  }
)

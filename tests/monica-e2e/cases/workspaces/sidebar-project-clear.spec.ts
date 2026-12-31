import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../../e2e/terminal/input/terminal-active-pane'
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

const allTasks = '打开活动，查看两端共享和独立手册的校对任务'
const mergedTasks = '在线程列表选项中选择合并的 shared-manual'
const peerTasks = '将活动主机限制为资料协作机'
const bothTasks = '恢复所有活动主机，保留共享手册筛选'
const removeTasks = '再限制到资料协作机，移除活动里的共享手册筛选'
const restoreTasks = '恢复全部主机，检查活动列表'
const localTask = '在活动中只选本机的 other-manual'
const peerTask = '清除活动项目筛选，再选资料协作机的 other-manual'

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
  'M038-04 · 在工作区和活动中移除跨主机筛选，两端记录恢复，同名异仓可各自单选',
  {
    tag: '@headful',
    annotation: [
      ...pointNotes('M038', {
        'scope/workspaceClear': [select, limit, remove, restore],
        'scope/workspaceNames': [compare, localOnly, remoteOnly],
        'scope/activity': [allTasks, mergedTasks],
        'scope/activityHost': [mergedTasks, peerTasks, bothTasks],
        'scope/clear': [peerTasks, removeTasks, restoreTasks],
        'scope/names': [localTask, peerTask]
      }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '在工作区和活动中选择同仓项目、限制主机、清除并区分同名项目。' },
      {
        type: '前提',
        description:
          '回环配对的两端各有两个项目。shared-manual 指向同一仓，other-manual 的远端地址不同。关闭实验性活动中心后，从列表顶部的「查看活动」进入。为四棵主树的真实终端分别准备一条测试活动。'
      },
      {
        type: '范围',
        description:
          '核对工作树卡片与活动行。代理状态由夹具提供，未验模型运行、跨机状态同步、群切换和物理双机。'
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
      const workspaceOptions = page.getByRole('button', {
        name: /^(工作区选项|Workspace options)/i
      })
      const options = page.getByRole('button', {
        name: /^(线程列表选项|会话列表选项|Thread list options)/i
      })
      const open = async (label: RegExp, root = menu) => {
        await (root === menu ? workspaceOptions : options).click()
        await root
          .getByRole('menuitem')
          .filter({ has: page.getByText(label) })
          .focus()
        await page.keyboard.press('ArrowRight')
      }
      const openProjects = () => open(/^(项目|Projects)$/i)
      const close = async (root = menu) => {
        await page.keyboard.press('Escape')
        if (await root.isVisible()) {
          await page.keyboard.press('Escape')
        }
        await expect(root).toBeHidden()
      }
      const changeHost = async (label: string | RegExp, root = menu) => {
        await open(/^(主机|Hosts)$/i, root)
        const box = page.getByRole('menuitemcheckbox').filter({
          has: page.getByText(label, { exact: true })
        })
        await box.click()
        await expect(box).toBeChecked()
        await close(root)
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
        const tasks = new Map([
          [a, '校对本机共享手册'],
          [b, '校对协作机共享手册'],
          [c, '校对本机独立手册'],
          [d, '校对协作机独立手册']
        ])
        const list = page.locator('[data-activity-virtual-list]:visible')
        const items = list.getByRole('listitem')
        const activityMenu = page.getByRole('menu').filter({
          has: page.getByText(/^(隐藏自动化创建的工作区|Hide automation-created)$/i)
        })
        const checkActivity = async (selected: string[], peer: boolean, visible: string[]) => {
          await expect
            .poll(() =>
              page.evaluate(() => {
                const state = window.__store!.getState()
                return {
                  ids: [...state.agentsFilterRepoIds].sort(),
                  hosts: state.agentsVisibleHostIds,
                  workspaces: state.filterRepoIds
                }
              })
            )
            .toEqual({
              ids: [...selected].sort(),
              hosts: peer ? [`runtime:${encodeURIComponent(env)}`] : null,
              workspaces: [d]
            })
          await expect(items).toHaveCount(visible.length)
          await expect(list.locator('[role=listitem][aria-current=true]')).toHaveCount(0)
          for (const id of visible) {
            await expect(
              list.getByRole('listitem', { name: tasks.get(id)!, exact: true })
            ).toBeInViewport()
          }
          return `活动列表显示「${(await items.evaluateAll((nodes) => nodes.map((el) => el.getAttribute('aria-label')))).join('」、「')}」，工作区仍只选协作机独立手册。`
        }
        const activity = ['M038/scope/activity']
        const single = ['M038/scope/activityHost']
        const reset = ['M038/scope/clear']
        const names = ['M038/scope/names']
        const activityProjects = () => open(/^(项目|Projects)$/i, activityMenu)
        await proof.check(
          allTasks,
          '工作区只选协作机独立手册时，活动仍有两端全部四条校对任务。',
          list,
          async () => {
            for (const id of [a, c, d, b]) {
              const tree = await selectMain(
                page,
                id === a || id === b ? shared : other,
                id === a || id === c ? null : env
              )
              expect(tree).toBe(trees.get(id))
              await ensureTerminalVisible(page)
              const pane = await waitForActivePaneHookDescriptor(page)
              expect(pane.worktreeId).toBe(tree)
              await page.evaluate(
                ({ paneKey, worktreeId, prompt }) => {
                  window
                    .__store!.getState()
                    .setAgentStatus(
                      paneKey,
                      { state: 'working', prompt, agentType: 'codex' },
                      'Codex',
                      undefined,
                      { worktreeId }
                    )
                },
                { ...pane, prompt: tasks.get(id)! }
              )
            }
            await page.evaluate(() =>
              window
                .__store!.getState()
                .updateSettingsOrThrow({ experimentalActivityCenter: false })
            )
            // Activity keeps a focused agent visible even when it does not match.
            await page.evaluate(() => {
              const state = window.__store!.getState()
              const tab = state.createTab(state.activeWorktreeId!)
              state.setActiveTab(tab.id)
            })
            const blank = await waitForActivePaneHookDescriptor(page)
            await expect
              .poll(() =>
                page.evaluate(
                  (key) => window.__store!.getState().agentStatusByPaneKey.has(key),
                  blank.paneKey
                )
              )
              .toBe(false)
            await page.getByRole('button', { name: /^(查看活动|View activity)$/i }).click()
            await expect(options).toBeVisible()
            return checkActivity([], false, [a, b, c, d])
          },
          activity
        )
        await proof.check(
          mergedTasks,
          '共享手册候选和选中数均为一，活动只保留两端共享手册。',
          list,
          async () => {
            await activityProjects()
            const choice = popup.getByRole('option').filter({ hasText: shared })
            await expect(choice).toHaveCount(1)
            await choice.click()
            await expect(popup.getByText('· 1', { exact: true })).toBeVisible()
            await close(activityMenu)
            return checkActivity([a, b], false, [a, b])
          },
          [...activity, ...single]
        )
        await proof.check(
          peerTasks,
          '只剩协作机共享手册，项目仍包含两端来源。',
          list,
          async () => {
            await changeHost(host, activityMenu)
            return checkActivity([a, b], true, [b])
          },
          [...single, ...reset]
        )
        await proof.check(
          bothTasks,
          '两端共享手册重新出现，仍不显示独立手册。',
          list,
          async () => {
            await changeHost(/^(所有主机|All hosts)$/i, activityMenu)
            return checkActivity([a, b], false, [a, b])
          },
          single
        )
        await proof.check(
          removeTasks,
          '清除后协作机两条都出现，本机两条仍不显示。',
          list,
          async () => {
            await changeHost(host, activityMenu)
            await checkActivity([a, b], true, [b])
            await activityProjects()
            await popup.getByRole('button', { name: /shared-manual/ }).click()
            await expect(clear).toBeDisabled()
            await close(activityMenu)
            return checkActivity([], true, [b, d])
          },
          reset
        )
        await proof.check(
          restoreTasks,
          '四条活动重新出现，两端都没有残留项目选择。',
          list,
          async () => {
            await changeHost(/^(所有主机|All hosts)$/i, activityMenu)
            return checkActivity([], false, [a, b, c, d])
          },
          reset
        )
        for (const [step, id, source] of [
          [localTask, c, '本机'],
          [peerTask, d, host]
        ] as const) {
          await proof.check(
            step,
            `同名候选标出两端来源，选择后只显示「${tasks.get(id)}」。`,
            list,
            async () => {
              if (id === d) {
                await activityProjects()
                await clear.click()
                await close(activityMenu)
                await checkActivity([], false, [a, b, c, d])
              }
              await activityProjects()
              await expect(choices).toHaveCount(2)
              await expect(choices.filter({ hasText: '本机' })).toBeVisible()
              await expect(choices.filter({ hasText: host })).toBeVisible()
              await choices.filter({ hasText: source }).click()
              await close(activityMenu)
              return checkActivity([id], false, [id])
            },
            names
          )
        }
      } finally {
        await proof.close()
      }
    } finally {
      await connection.revoke()
    }
  }
)

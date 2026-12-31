import {
  emitCodexHookStatus,
  readHookEndpoint
} from '../../../e2e/app-fixtures/agent-hook-endpoint'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../../e2e/terminal/input/terminal-active-pane'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { groups, prepareTeams } from '../../support/team-directory'
import { directory, git, notes, versionTest } from '../../support/version-projects'

const test = versionTest((a, b) => {
  for (const [dir, name] of [
    [a, 'manual'],
    [b, 'library']
  ]) {
    git(dir, 'remote', 'add', 'origin', `http://127.0.0.1:1/docs/${name}.git`)
  }
})
const start = '在全部团队中查看工作树和版本目录，确认活动已筛选项目 B'
const narrow = '在工作区选项选择交付组'
const both = '切换到研发组，再核对同时登记在两组的项目 B'
const select = '在研发组中只选项目 A，核对工作树和版本入口'
const check = '打开活动的项目筛选，查看已选项目'

test(
  'M200-02 · 切换团队再筛选本机项目，工作树与版本入口同步变化，活动仍保留原选择',
  notes(
    'M200',
    {
      'filter/intersection': [both, select],
      'filter/activity': [start, narrow, both, select, check],
      'identity/shared': [start, narrow, both]
    },
    '在版本工作区切换两个团队，最后对照独立的活动筛选。',
    '本机两个真实仓库各有一条回环钩子产生的终端活动。隔离的群目录响应将 A、B 登记到研发组，B 同时登记到交付组。实验性活动中心关闭，列表顶部「查看活动」已选 B。',
    '核对本机工作树与版本入口、活动项目选择。未验证物理双机、远端授权、版本材料或外部群服务。',
    true
  ),
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    const { side, A, B, repos } = await directory(page, projects, true)
    const sources = await page.evaluate(async (ids) => {
      const store = window.__store!
      for (const id of ids) {
        await store.getState().updateRepo(id, { projectVisibility: 'team' })
      }
      await store.getState().fetchRepos({ runtimeEnvironmentId: null })
      const s = store.getState()
      s.setFilterRepoIds([])
      s.setVisibleWorkspaceHostIds(['local'])
      await s.updateSettingsOrThrow({ experimentalActivityCenter: false })
      s.setAgentsFilterRepoIds([])
      s.setGroupBy('repo')
      return ids.map((id) => {
        const repo = s.repos.find((r) => r.id === id)
        const tree = s.worktreesByRepo[id]?.find((w) => w.isMainWorktree)
        if (!repo?.gitRemoteIdentity?.canonicalKey || !tree || repo.projectVisibility !== 'team') {
          throw new Error('缺少团队项目、仓库身份或主工作树')
        }
        return {
          id,
          name: repo.displayName,
          key: repo.gitRemoteIdentity.canonicalKey,
          tree: tree.id
        }
      })
    }, repos)
    expect(new Set(sources.map((s) => s.key)).size).toBe(2)
    const endpoint = await readHookEndpoint(electronApp)
    const prompts = ['检查甲库目录', '检查乙库索引']
    for (const [i, item] of sources.entries()) {
      await page.evaluate(
        (tree) => window.__store!.getState().setActiveWorktree(tree, 'local'),
        item.tree
      )
      await ensureTerminalVisible(page)
      const pane = await waitForActivePaneHookDescriptor(page)
      expect(pane.worktreeId).toBe(item.tree)
      await emitCodexHookStatus(endpoint, { ...pane, state: 'working', prompt: prompts[i] })
    }
    // Keep a neutral terminal active; pinned activity rows bypass the scope filter.
    await page.evaluate(() => {
      const state = window.__store!.getState()
      state.setActiveTab(state.createTab(state.activeWorktreeId!).id)
    })
    await waitForActivePaneHookDescriptor(page)
    const activityRows = page.locator('[data-activity-virtual-list]:visible [role=listitem]')
    const openActivity = page.getByRole('button', { name: /^(查看活动|View activity)$/i })
    const onlyB = async () => {
      await expect(activityRows).toHaveCount(1)
      await expect(activityRows).toHaveAttribute('aria-label', prompts[1])
      await expect(activityRows).not.toHaveAttribute('aria-current', 'true')
      await expect(activityRows).toBeInViewport()
      return activityRows.innerText()
    }
    await openActivity.click()
    await expect(activityRows).toHaveCount(2)
    for (const prompt of prompts) {
      await expect(activityRows.filter({ hasText: prompt })).toBeInViewport()
    }
    await page.evaluate((id) => window.__store!.getState().setAgentsFilterRepoIds([id]), repos[1])
    await onlyB()
    await page.getByRole('button', { name: /^(关闭活动视图|Turn off activity view)$/i }).click()
    const ui = await prepareTeams(electronApp, page)
    await electronApp.evaluate(({ ipcMain }, rows) => {
      ipcMain.removeHandler('teamCollaboration:readDirectory')
      ipcMain.handle('teamCollaboration:readDirectory', (_event, { groupId, spaceId }) => {
        if (!['101:501', '102:502'].includes(`${groupId}:${spaceId}`)) {
          throw new Error('未登记的测试团队')
        }
        const member = `fixture-member-${groupId}`
        return {
          currentMemberId: member,
          fileId: `version-${spaceId}`,
          directory: {
            schema_version: 1,
            team_group_id: groupId,
            team_space_id: spaceId,
            identity_source: 'welink-cli',
            hosts: [
              {
                member_id: member,
                name: '测试成员',
                identity_source: 'welink-cli',
                orca_endpoint: `fixture-${groupId}`
              }
            ],
            projects: (groupId === '101' ? rows : rows.slice(1)).map(({ id, key, name }) => ({
              repo_id: key,
              name,
              source: { member_id: member, local_repo_id: id }
            }))
          }
        }
      })
    }, sources)
    await ui.multi(groups.slice(0, 2))
    await ui.submit.click()
    await expect(ui.dialog).toBeHidden()
    await ui.bindings(groups.slice(0, 2))
    const workspaces = page.getByRole('button', { name: '版本工作区', exact: true })
    await workspaces.click()
    const rows = side.locator('[role=option][data-worktree-id]')
    const menu = page.getByRole('menu').filter({ hasText: /分组依据|Group by/i })
    const open = async (label: RegExp) => {
      await page.getByRole('button', { name: /^(工作区选项|Workspace options)/i }).click()
      await menu
        .getByRole('menuitem')
        .filter({ has: page.getByText(label) })
        .focus()
      await page.keyboard.press('ArrowRight')
    }
    const close = async () => {
      await page.keyboard.press('Escape')
      if (await menu.isVisible()) {
        await page.keyboard.press('Escape')
      }
      await expect(menu).toBeHidden()
    }
    const choose = async (name: string) => {
      await open(/^(团队|Team)$/i)
      const team = page.getByRole('menuitemradio', { name, exact: true })
      await team.click()
      await expect(team).toBeChecked()
      await close()
    }
    const observe = async (visible: number[], selected: string[] = []) => {
      await expect(rows).toHaveCount(visible.length)
      for (const [i, entry] of [A, B].entries()) {
        const card = rows.and(page.locator(`[data-worktree-id=${JSON.stringify(sources[i].tree)}]`))
        if (visible.includes(i)) {
          await expect(card).toBeInViewport()
          await expect(entry).toBeInViewport()
        } else {
          await expect(card).toHaveCount(0)
          await expect(entry).toHaveCount(0)
        }
      }
      expect(
        await page.evaluate(() => {
          const s = window.__store!.getState()
          return [s.visibleWorkspaceHostIds, s.filterRepoIds, s.agentsFilterRepoIds]
        })
      ).toEqual([['local'], selected, [repos[1]]])
      return `本机工作树和版本入口均为 ${visible.map((i) => sources[i].name).join('、')}，活动仍只选 B。`
    }
    const active = 'M200/filter/activity'
    const shared = 'M200/identity/shared'
    const intersection = 'M200/filter/intersection'
    const proof = await evidence(page, info)
    try {
      await proof.check(
        start,
        '本机 A、B 各有一棵主树和一个版本入口。',
        side,
        () => observe([0, 1]),
        [active, shared]
      )
      await proof.check(
        narrow,
        '只显示 B 的主树和版本入口。',
        side,
        async () => {
          await choose('交付组')
          return observe([1])
        },
        [active, shared]
      )
      await proof.check(
        both,
        'A 恢复，B 仍只有一行。',
        side,
        async () => {
          await choose('研发组')
          return observe([0, 1])
        },
        [active, shared, intersection]
      )
      await proof.check(
        select,
        '只剩 A 的主树和版本入口。',
        side,
        async () => {
          await open(/^(项目|Projects)$/i)
          await page.getByRole('option', { name: /project-A/ }).click()
          await close()
          return observe([0], [repos[0]])
        },
        [active, intersection]
      )
      const selected = page.getByRole('button', { name: /project-B/ })
      const popup = page.getByRole('menu').filter({ has: selected })
      await proof.check(
        check,
        '只显示 B 的「检查乙库索引」，筛选仍只选 B，A 在可选列表中。',
        popup,
        async () => {
          await openActivity.click()
          const visible = await onlyB()
          await page
            .getByRole('button', { name: /^(线程列表选项|会话列表选项|Thread list options)/i })
            .click()
          await page
            .getByRole('menuitem')
            .filter({ has: page.getByText(/^(项目|Projects)$/i) })
            .focus()
          await page.keyboard.press('ArrowRight')
          await expect(popup.getByText('· 1', { exact: true })).toBeVisible()
          await expect(popup.getByRole('option', { name: /project-A/ })).toBeVisible()
          return `活动仅显示「${visible}」，项目选择为「${await popup.innerText()}」。`
        },
        [active]
      )
    } finally {
      await proof.close()
    }
  }
)

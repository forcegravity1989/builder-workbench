import { dirname, join } from 'node:path'
import { launchHeadlessPairedRuntimeHost } from '../../../e2e/app-fixtures/headless-paired-runtime-host'
import { selectPairedRuntimeEnvironment } from '../../../e2e/app-fixtures/paired-client-runtime-environment'
import { verifyRuntimeListener } from '../../support/loopback'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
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
async function setupTeams(
  electronApp: Parameters<typeof prepareTeams>[0],
  page: Parameters<typeof prepareTeams>[1],
  sources: { id: string; name: string; key: string }[],
  peer?: { id: string; name: string; key: string; environment: string }
) {
  const ui = await prepareTeams(electronApp, page)
  await electronApp.evaluate(
    ({ ipcMain }, { rows, peer }) => {
      ipcMain.removeHandler('teamCollaboration:readDirectory')
      ipcMain.handle('teamCollaboration:readDirectory', (_event, { groupId, spaceId }) => {
        if (!['101:501', '102:502'].includes(`${groupId}:${spaceId}`)) {
          throw new Error('未登记的测试团队')
        }
        const member = `fixture-member-${groupId}`
        const remote = groupId === '102' && peer
        const owner = remote ? 'fixture-peer' : member
        const entries = remote ? [remote] : groupId === '101' ? rows : rows.slice(1)
        return {
          environmentIdsByMember: remote ? { [owner]: [remote.environment] } : {},
          currentMemberId: member,
          fileId: `version-${spaceId}`,
          directory: {
            schema_version: 1,
            team_group_id: groupId,
            team_space_id: spaceId,
            identity_source: 'welink-cli',
            hosts: [
              ...(remote
                ? [
                    {
                      member_id: owner,
                      name: '文档主机',
                      identity_source: 'welink-cli',
                      orca_endpoint: 'fixture-peer'
                    }
                  ]
                : []),
              {
                member_id: member,
                name: '测试成员',
                identity_source: 'welink-cli',
                orca_endpoint: `fixture-${groupId}`
              }
            ],
            projects: entries.map(({ id, key, name }) => ({
              repo_id: key,
              name,
              source: { member_id: owner, local_repo_id: id }
            }))
          }
        }
      })
    },
    { rows: sources, peer }
  )
  await ui.multi(groups.slice(0, 2))
  await ui.submit.click()
  await expect(ui.dialog).toBeHidden()
  await ui.bindings(groups.slice(0, 2))
  const workspaces = page.getByRole('button', { name: '版本工作区', exact: true })
  await workspaces.click()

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

  return { open, close, choose }
}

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
    const { open, close, choose } = await setupTeams(electronApp, page, sources)
    const rows = side.locator('[role=option][data-worktree-id]')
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
const localVersion = '选研发组和本机，在版本目录中先看两个项目再只看 A'
const noVersion = '保持研发组，恢复全部项目并只看文档主机'
const remoteVersion = '保持文档主机，改为交付组'
const merged = '在全部团队中只选合并的 project-A'
const smaller = '切到只登记本机两仓的研发组'
const clearTeam = '移除选中的 project-A，核对组内对照项目'
const everyone = '返回全部团队，检查两台主机的选择和工作树'

test.use({ trace: 'off' })

test.describe(() => {
  test.use({ workbenchAppExtraEnv: { MONICA_E2E_DESKTOP_NETWORK: '1' } })
  test(
    'M038-05 · 切群移除项目后恢复全部团队，两台主机都不残留筛选',
    {
      annotation: [
        ...pointNotes(
          'M038',
          { 'scope/teamClear': [merged, smaller, clearTeam, everyone] },
          { M200: { 'filter/version': [localVersion, noVersion, remoteVersion] } }
        ),
        { type: '环境', description: '本机双进程' },
        {
          type: '场景',
          description:
            '本机与回环主机各有 A 和 B，A 同仓，B 同名异仓。研发组仅登记本机 A 和 B，交付组只登记文档主机 A。'
        },
        { type: '前提', description: '使用隔离群目录响应和实际主机配对，两端各有两棵临时主树。' },
        {
          type: '范围',
          description: '核对真实工作区筛选、选择编号和可见工作树，未连接外部群服务和物理双机。'
        }
      ]
    },
    async ({ workbenchPage: page, projects, electronApp }, info) => {
      test.skip(process.env.MONICA_E2E_PAIRED !== '1', '需显式选择本机双进程用例')
      info.setTimeout(180000)
      const client = await electronApp.evaluate(({ app }) => ({
        dir: app.getPath('userData'),
        pid: process.pid
      }))
      await verifyRuntimeListener(client.dir, client.pid)
      const { side, repos } = await directory(page, projects, true)
      const local = await page.evaluate(async (ids) => {
        const store = window.__store!
        for (const id of ids) {
          await store.getState().updateRepo(id, { projectVisibility: 'team' })
        }
        await store.getState().fetchRepos({ runtimeEnvironmentId: null })
        const s = store.getState()
        s.setGroupBy('repo')
        s.setFilterRepoIds([])
        return ids.map((id) => {
          const repo = s.repos.find((r) => r.id === id)!
          return {
            id,
            name: repo.displayName,
            key: repo.gitRemoteIdentity!.canonicalKey,
            tree: s.worktreesByRepo[id].find((t) => t.isMainWorktree)!.id
          }
        })
      }, repos)
      const host = await launchHeadlessPairedRuntimeHost({
        pinnedServePort: true,
        loopbackOnly: true
      })
      try {
        if (!host.pinnedPort) {
          throw new Error('缺少回环端口')
        }
        await verifyRuntimeListener(
          host.userDataDir,
          await host.app.evaluate(() => process.pid),
          host.pinnedPort
        )
        const remote = []
        for (const [source, name] of [
          [projects.A, 'manual'],
          [projects.B, 'other']
        ]) {
          const dir = join(dirname(source), `peer-${name}`)
          git(dirname(source), 'clone', '--no-hardlinks', source, dir)
          git(dir, 'remote', 'set-url', 'origin', `http://127.0.0.1:1/docs/${name}.git`)
          const displayName = remote.length ? local[1].name : 'project-A-远端'
          const {
            result: { repo }
          } = await host.client.call<{ repo: { id: string } }>('repo.add', {
            path: dir,
            kind: 'git',
            displayName
          })
          await host.client.call('repo.update', {
            repo: `id:${repo.id}`,
            updates: { projectVisibility: 'team' }
          })
          remote.push({ id: repo.id, name: displayName })
        }
        const env = await selectPairedRuntimeEnvironment(page, {
          name: '文档主机',
          pairingUrl: host.offer.pairingUrl,
          reusedProfile: false
        })
        const [a, b] = local
        const c = { ...remote[0], tree: await selectMain(page, remote[0].name, env) }
        const d = { ...remote[1], tree: await selectMain(page, remote[1].name, env) }
        await selectMain(page, a.name, null)
        await page.evaluate(() => window.__store!.getState().setVisibleWorkspaceHostIds(null))
        const { open, close, choose } = await setupTeams(electronApp, page, local, {
          ...c,
          key: a.key,
          environment: env
        })
        const all = [a, b, c, d]
        expect(new Set(all.map((t) => t.id)).size).toBe(4)
        expect(new Set(all.map((t) => t.tree)).size).toBe(4)
        const rows = side.locator('[role=option][data-worktree-id]')
        const check = async (visible: typeof all, selected: string[]) => {
          await expect
            .poll(() => page.evaluate(() => [...window.__store!.getState().filterRepoIds].sort()))
            .toEqual([...selected].sort())
          await expect(rows).toHaveCount(visible.length)
          for (const row of visible) {
            await expect(
              rows.and(page.locator(`[data-worktree-id=${JSON.stringify(row.tree)}]`))
            ).toBeInViewport()
          }
          const names = visible
            .map((row) => `${repos.includes(row.id) ? '本机' : '文档主机'}${row.name}`)
            .join('、')
          return `显示${names}，选中来源数 ${selected.length}`
        }
        const proof = await evidence(page, info)
        const keys = ['M038/scope/teamClear']
        try {
          await proof.check(
            merged,
            '只剩两端 A，选中两份来源。',
            side,
            async () => {
              await check(all, [])
              await open(/^(项目|Projects)$/i)
              const option = page.getByRole('option', { name: /project-A/ })
              await expect(option).toHaveCount(1)
              await option.click()
              await close()
              return check([a, c], [a.id, c.id])
            },
            keys
          )
          await proof.check(
            smaller,
            '只见本机 A，先前选中的两份来源仍在。',
            side,
            async () => {
              await choose('研发组')
              return check([a], [a.id, c.id])
            },
            keys
          )
          await proof.check(
            clearTeam,
            '两份选择都清空，只见本机 A 和 B。',
            side,
            async () => {
              await open(/^(项目|Projects)$/i)
              const popup = page
                .getByRole('menu')
                .filter({ has: page.getByRole('button', { name: /^(清除|Clear)$/i }) })
              await popup.getByRole('button', { name: /project-A/ }).click()
              await close()
              return check([a, b], [])
            },
            keys
          )
          await proof.check(
            everyone,
            '没有残留选择，四棵主树均回来。',
            side,
            async () => {
              await choose('全部团队')
              return check(all, [])
            },
            keys
          )
          const versions = side.locator('[data-workbench-versions]')
          const see = async (visible: typeof all, selected: string[], hostId: string) => {
            const result = await check(visible, selected)
            expect(
              await page.evaluate(() => window.__store!.getState().visibleWorkspaceHostIds)
            ).toEqual([hostId])
            await expect(versions).toHaveCount(visible.length)
            for (const project of visible) {
              await expect(versions.getByText(project.name, { exact: true })).toBeInViewport()
            }
            return `${result}，版本入口数 ${await versions.count()}`
          }
          const hostOnly = async (label: RegExp) => {
            await open(/^(主机|Hosts)$/i)
            const item = page.getByRole('menuitemcheckbox').filter({ has: page.getByText(label) })
            await item.click()
            await expect(item).toBeChecked()
            await close()
          }
          const versionKeys = ['M200/filter/version']
          const owner = `runtime:${encodeURIComponent(env)}`
          await proof.check(
            localVersion,
            '本机先显示 A 和 B，单选后只显示 A 的工作树和版本入口。',
            side,
            async () => {
              await choose('研发组')
              await hostOnly(/^(本机|本地|本地 Windows|此电脑|This computer|Local|Local Windows)$/i)
              const before = await see([a, b], [], 'local')
              await open(/^(项目|Projects)$/i)
              await page.getByRole('option', { name: /project-A/ }).click()
              await close()
              return `${before}。${await see([a], [a.id], 'local')}`
            },
            versionKeys
          )
          await proof.check(
            noVersion,
            '工作树和版本入口都为空。',
            side,
            async () => {
              await open(/^(项目|Projects)$/i)
              await page.getByRole('button', { name: /^(清除|Clear)$/i }).click()
              await close()
              await see([a, b], [], 'local')
              await hostOnly(/^(所有主机|All hosts)$/i)
              await hostOnly(/^文档主机$/)
              return see([], [], owner)
            },
            versionKeys
          )
          await proof.check(
            remoteVersion,
            '只显示文档主机 A 的工作树和远端版本入口。',
            side,
            async () => {
              await choose('交付组')
              return see([c], [], owner)
            },
            versionKeys
          )
        } finally {
          await proof.close()
        }
      } finally {
        await host.dispose()
      }
    }
  )
})

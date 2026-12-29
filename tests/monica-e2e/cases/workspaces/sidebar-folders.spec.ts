import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { folderWorkspaceKey } from '../../../../src/shared/workspace/identity/workspace-scope'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { projectLinks, projectTest } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'
import { notes } from '../../support/version-projects'

const before = '查看本机两个组的文件夹'
const select = '在工作区选项中只选 project-A'
const clear = '清除项目筛选'

projectTest(
  'M038-02 · 只选项目 A 时保留同组文件夹，清除后另一组文件夹恢复',
  notes(
    'M038',
    {
      'folders/group': [before, select],
      'folders/unrelated': [before, select],
      'folders/restore': [select, clear]
    },
    '从工作区选项筛选项目，核对两张文件夹卡片和本机范围。',
    '项目 A 所在组有甲资料，另一独立组有乙资料。两个文件夹均在本机创建。',
    '只验本机文件夹和主机选择保持，未验其他设备、远程主机或活动中心。',
    true
  ),
  async ({ workbenchPage: page, projects }, info) => {
    await handleStatusNotice(page)
    await projectLinks(page, projects)
    const folders = ['甲资料', '乙资料'].map((name, index) => {
      const folderPath = path.join(path.dirname(projects.A), `docs-${index}`)
      mkdirSync(folderPath)
      return { name, folderPath }
    })
    const setup = await page.evaluate(async (folders) => {
      const store = window.__store!
      const a = store.getState().repos.find((r) => r.displayName === 'project-A')
      if (!a) {
        throw new Error('缺少项目 A')
      }
      const ids: string[] = []
      for (const folder of folders) {
        const group = await window.api.projectGroups.create({
          name: `${folder.name}组`,
          parentPath: folder.folderPath,
          createdFrom: 'folder-scan'
        })
        await store.getState().fetchProjectGroups()
        if (!group) {
          throw new Error('未能建立资料组')
        }
        if (!ids.length) {
          const moved = await window.api.projectGroups.moveProject({
            projectId: a.id,
            groupId: group.id,
            hostId: 'local'
          })
          if (moved?.projectGroupId !== group.id) {
            throw new Error('项目 A 未加入甲资料组')
          }
          await store.getState().fetchRepos({ runtimeEnvironmentId: null })
        }
        const workspace = await store.getState().createFolderWorkspace(
          {
            projectGroupId: group.id,
            ...folder
          },
          { runtimeEnvironmentId: null }
        )
        if (!workspace) {
          throw new Error('未能创建文件夹工作区')
        }
        ids.push(workspace.folderWorkspace.id)
      }
      store.getState().setGroupBy('repo')
      store.getState().setVisibleWorkspaceHostIds(['local'])
      return { ids, project: a.id }
    }, folders)
    const sidebar = page.locator('[data-worktree-sidebar-container]')
    const [a, b] = setup.ids.map((id) =>
      sidebar.locator(`[role=option][data-worktree-id="${folderWorkspaceKey(id)}"]`)
    )
    async function observe(selected: boolean) {
      await expect
        .poll(() =>
          page.evaluate(() => {
            const state = window.__store!.getState()
            return { projects: state.filterRepoIds, hosts: state.visibleWorkspaceHostIds }
          })
        )
        .toEqual({ projects: selected ? [setup.project] : [], hosts: ['local'] })
      await expect(a).toBeInViewport()
      await expect(a).toContainText('甲资料')
      if (selected) {
        await expect(b).toHaveCount(0)
      } else {
        await expect(b).toBeInViewport()
        await expect(b).toContainText('乙资料')
      }
      return `主机限定本机，甲资料 ${await a.count()} 行，乙资料 ${await b.count()} 行。`
    }
    async function choose(selected: boolean) {
      await page.getByRole('button', { name: /^(工作区选项|Workspace options)/i }).click()
      const menu = page.getByRole('menu').filter({ hasText: /分组依据|Group by/i })
      await menu
        .getByRole('menuitem')
        .filter({ has: page.getByText(/^(项目|Projects)$/i) })
        .focus()
      await page.keyboard.press('ArrowRight')
      const reset = page.getByRole('button', { name: /^(清除|Clear)$/i })
      const popup = page.getByRole('menu').filter({ has: reset })
      await (selected ? popup.getByText('project-A', { exact: true }) : reset).click()
      if (await popup.isVisible()) {
        await page.keyboard.press('Escape')
      }
      if (await menu.isVisible()) {
        await page.keyboard.press('Escape')
      }
      await expect(menu).toBeHidden()
      return observe(selected)
    }
    const proof = await evidence(page, info)
    const pair = ['M038/folders/group', 'M038/folders/unrelated']
    try {
      await proof.check(before, '甲资料与乙资料各有一张卡片。', sidebar, () => observe(false), pair)
      await proof.check(
        select,
        '保留甲资料，隐藏乙资料，主机仍为本机。',
        sidebar,
        () => choose(true),
        [...pair, 'M038/folders/restore']
      )
      await proof.check(clear, '两张原卡片恢复，主机仍为本机。', sidebar, () => choose(false), [
        'M038/folders/restore'
      ])
    } finally {
      await proof.close()
    }
  }
)

import path from 'node:path'
import type { Locator } from '@playwright/test'
import { folderWorkspaceKey } from '../../../../src/shared/workspace/identity/workspace-scope'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../../e2e/terminal/input/terminal-active-pane'
import { evidence } from '../../support/evidence'
import { hierarchy } from '../../support/hierarchy'
import { git, notes, versionTest } from '../../support/version-projects'

const test = versionTest((repo) => {
  git(repo, 'worktree', 'add', '-b', 'workbench-e2e-secondary', `${repo}-child`, 'main')
}, 2)
const original = '按项目分组，查看资料组内的父子工作区和资料文件夹下的会话'
const change = '在设置的外观页选择强调，返回资料组'
const nested = '对照父子工作区的标题和位置'
const folderStep = '对照资料文件夹和下方会话的位置'

async function left(el: Locator) {
  await expect(el).toBeInViewport()
  return el.evaluate((node) => node.getBoundingClientRect().left)
}

test(
  'M205-04 · 强调资料组层级时，子工作区不重复缩进，文件夹和会话一起右移',
  notes(
    'M205',
    {
      'hierarchy/nested': [original, change, nested],
      'hierarchy/folder': [original, change, folderStep]
    },
    '在同一资料组中对照默认和强调两种样式。',
    '隔离项目的主树和草稿树具有父子关系。资料文件夹另有终端，夹具提供校对会话状态。使用经典卡片。',
    '检查群组、项目和工作区字号及实际横坐标，不验证模型执行或远端同步。'
  ),
  async ({ workbenchPage: page, seededRepoPath, projects }, info) => {
    const view = await hierarchy(page, seededRepoPath)
    const family = await page.evaluate(
      async ({ root, folderPath }) => {
        const store = window.__store!
        const repo = store.getState().repos.find((r) => r.displayName === 'project-A')!
        const trees = store.getState().worktreesByRepo[repo.id]
        const parent = trees.find((tree) => tree.isMainWorktree)!.id
        const child = trees.find((tree) => !tree.isMainWorktree)!.id
        await store.getState().updateSettingsOrThrow({
          experimentalNewWorktreeCardStyle: false,
          experimentalWorktreeCardV2: false
        })
        const group = await window.api.projectGroups.create({
          name: '资料组',
          parentPath: root,
          createdFrom: 'folder-scan'
        })
        if (!group) {
          throw new Error('未能创建资料组')
        }
        await store.getState().fetchProjectGroups()
        const moved = await window.api.projectGroups.moveProject({
          projectId: repo.id,
          groupId: group.id,
          hostId: 'local'
        })
        if (moved?.projectGroupId !== group.id) {
          throw new Error('项目未归入资料组')
        }
        await store.getState().fetchRepos({ runtimeEnvironmentId: null })
        await store.getState().assignWorktreeParent(child, {
          parentWorktreeId: parent,
          executionHostId: 'local'
        })
        const folder = await store
          .getState()
          .createFolderWorkspace(
            { projectGroupId: group.id, name: '参考资料', folderPath },
            { runtimeEnvironmentId: null }
          )
        if (!folder) {
          throw new Error('未能创建资料文件夹工作区')
        }
        return { parent, child, folder: folder.folderWorkspace.id }
      },
      { root: path.dirname(projects.A), folderPath: projects.B }
    )
    const side = view.sidebar
    const group = side.getByText('资料组', { exact: true })
    const project = side.locator('[data-repo-header-id]').getByText('project-A', { exact: true })
    const row = (id: string) =>
      side.locator(`[role=option][data-worktree-id=${JSON.stringify(id)}]`)
    const folder = row(folderWorkspaceKey(family.folder))
    const titles = [row(family.parent), row(family.child), folder].map((el) =>
      el.locator('[data-worktree-title-inline-rename]')
    )
    const prompt = '校对资料目录'
    const task = folder.locator('[data-workspace-agent-row]').getByText(prompt, { exact: true })
    await folder.click()
    await ensureTerminalVisible(page)
    const pane = await waitForActivePaneHookDescriptor(page)
    expect(pane.worktreeId).toBe(folderWorkspaceKey(family.folder))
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
      { ...pane, prompt }
    )
    const rows = [...titles, task]
    const before: number[] = []
    const proof = await evidence(page, info)
    const treeKey = 'M205/hierarchy/nested'
    const folderKey = 'M205/hierarchy/folder'
    try {
      await proof.check(
        original,
        '群组和项目标题为 13 像素，子工作区已有连接线和缩进，会话位于文件夹内。',
        side,
        async () => {
          for (const label of [group, project, ...titles]) {
            await expect(label).toHaveCSS('font-size', '13px')
          }
          await expect(side.locator('[data-worktree-card-v2]')).toHaveCount(0)
          await expect(side.locator('[data-worktree-lineage-guide=branch]')).toHaveCount(1)
          before.push(...(await Promise.all(rows.map(left))))
          expect(before[1]).toBeGreaterThan(before[0])
          return `父树、子树、文件夹和会话的左缘分别为 ${before.join('、')} 像素。`
        },
        [treeKey, folderKey]
      )
      await proof.check(
        change,
        '群组和项目名变成 14 像素半粗体，仍为经典卡片。',
        side,
        async () => {
          await view.preferences(true)
          await view.close()
          for (const label of [group, project]) {
            await expect(label).toHaveCSS('font-size', '14px')
            await expect(label).toHaveCSS('font-weight', '600')
          }
          await expect(side.locator('[data-worktree-card-v2]')).toHaveCount(0)
          return '资料组和项目 A 标题均为 14 像素、字重 600。'
        },
        [treeKey, folderKey]
      )
      await proof.check(
        nested,
        '父子标题均为 12 像素，各向右移 10 像素，父子相对缩进不变。',
        side,
        async () => {
          await expect(side.locator('[data-worktree-lineage-guide=branch]')).toHaveCount(1)
          const after = []
          for (const [index, title] of titles.slice(0, 2).entries()) {
            await expect(title).toHaveCSS('font-size', '12px')
            after.push(await left(title))
            expect(after[index] - before[index]).toBeCloseTo(10, 1)
          }
          return `父子标题左缘分别为 ${after.join('、')} 像素，相对缩进 ${after[1] - after[0]} 像素。`
        },
        [treeKey]
      )
      await proof.check(
        folderStep,
        '文件夹标题变成 12 像素，标题和校对会话都向右移 10 像素。',
        folder,
        async () => {
          await expect(titles[2]).toHaveCSS('font-size', '12px')
          const shift = [(await left(titles[2])) - before[2], (await left(task)) - before[3]]
          expect(shift).toEqual([10, 10])
          return `文件夹和「${await task.innerText()}」分别向右移 ${shift.join('、')} 像素。`
        },
        [folderKey]
      )
    } finally {
      await proof.close()
    }
  }
)

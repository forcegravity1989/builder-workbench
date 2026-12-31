import { dirname, join } from 'node:path'
import {
  emitCodexHookStatus,
  readHookEndpoint
} from '../../../e2e/app-fixtures/agent-hook-endpoint'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../../e2e/terminal/input/terminal-active-pane'
import { prepareCard } from '../../support/card'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { projectTest } from '../../support/project-links'
import { git } from '../../support/version-projects'

const origin = 'https://127.0.0.1:1/monica-e2e/notes.git'
const prompt = '校对第七章'
const menu = '在主树停留，右击审阅草稿下的「校对第七章」，展开工作区'
const open = '选择复制到其他机器，查看来源、继续方式和来源会话'

const test = projectTest.extend({
  minimumSeededWorktreeCount: 2,
  seededRepoPath: async ({ projects }, provideFixture) => {
    git(projects.A, 'remote', 'add', 'origin', origin)
    git(
      projects.A,
      'worktree',
      'add',
      '-b',
      'workbench-e2e-secondary',
      join(dirname(projects.A), 'draft')
    )
    await provideFixture(projects.A)
  }
})

test.use({ trace: 'off' })
test(
  'M093-06 · 从非当前工作树的会话行打开复制，默认复制该树并开新会话',
  {
    annotation: [
      ...pointNotes('M093', { 'entry/session': [menu, open] }),
      { type: '环境', description: '本机工作树' },
      { type: '场景', description: '在主工作树阅读材料时，从另一棵树的会话菜单准备复制审阅草稿。' },
      {
        type: '前提',
        description:
          '隔离仓库有两棵工作树。向第二棵树的真实终端上报合成的 Codex 活动，由工作台生成会话行。'
      },
      {
        type: '范围',
        description: '仅核对会话行菜单和弹窗默认值，未使用真实模型账号、读取真实历史或提交复制。'
      }
    ]
  },
  async ({ workbenchPage: page, electronApp, seededRepoPath }, info) => {
    const { main, card } = await prepareCard(page, seededRepoPath)
    const current = () => page.evaluate(() => window.__store!.getState().activeWorktreeId)
    const mainId = await main.getAttribute('data-worktree-id')
    const otherId = await card.getAttribute('data-worktree-id')
    expect(mainId).toBeTruthy()
    expect(otherId).toBeTruthy()
    expect(mainId).not.toBe(otherId)
    await card.click()
    await expect.poll(current).toBe(otherId)
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const store = window.__store!
          await store.getState().fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
          const state = store.getState()
          return state.repos.find((r) => r.id === state.activeRepoId)?.gitRemoteIdentity?.remoteUrl
        })
      )
      .toBe(origin)
    await ensureTerminalVisible(page)
    const pane = await waitForActivePaneHookDescriptor(page)
    expect(pane.worktreeId).toBe(otherId)
    const row = card.locator('[data-workspace-agent-row]').getByText(prompt, { exact: true })
    await expect(row).toHaveCount(0)
    const endpoint = await readHookEndpoint(electronApp)
    await emitCodexHookStatus(endpoint, { ...pane, state: 'working', prompt })
    await expect(row).toBeVisible({ timeout: 15000 })
    await main.click()
    await expect.poll(current).toBe(mainId)
    const copy = page.getByRole('menuitem', { name: '复制到其他机器…', exact: true })
    const dialog = page.getByRole('dialog', { name: '复制并继续' })
    const proof = await evidence(page, info)
    try {
      await proof.check(
        menu,
        '活动会话仍在审阅草稿下，右击会话可见「打开」，展开「工作区」可选复制。',
        copy,
        async () => {
          await expect(main.getByText(prompt, { exact: true })).toHaveCount(0)
          await expect(row).toBeVisible()
          await row.click({ button: 'right' })
          await expect(page.getByRole('menuitem', { name: '打开', exact: true })).toBeVisible()
          await page.getByRole('menuitem', { name: '工作区', exact: true }).hover()
          await expect(copy).toBeVisible()
          await expect(copy).toBeEnabled()
          return `从「${await row.innerText()}」的工作区子菜单可选「${await copy.innerText()}」。`
        },
        ['M093/entry/session']
      )
      await proof.check(
        open,
        '来源显示审阅草稿，默认复制工作树，来源会话为空并显示开新会话。',
        dialog,
        async () => {
          await copy.click()
          const source = dialog.getByText('审阅草稿', { exact: true })
          await expect(source).toBeVisible()
          const mode = dialog.getByRole('combobox', { name: '继续方式' })
          const session = dialog.getByRole('combobox', { name: '来源会话' })
          await expect(mode).toHaveValue('tree')
          await expect(session).toHaveValue('')
          const selected = session.locator('option:checked')
          await expect(selected).toHaveText('开新会话')
          return `${await source.innerText()} · ${await mode.locator('option:checked').innerText()} · ${await selected.innerText()}`
        },
        ['M093/entry/session']
      )
    } finally {
      await proof.close()
    }
  }
)

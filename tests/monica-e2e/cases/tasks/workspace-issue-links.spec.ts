import { z } from 'zod'
import type { Page } from '@playwright/test'
import type { CodeHubApi } from '../../../../src/shared/codehub-api'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { projectLinks } from '../../support/project-links'
import { taskTest, taskSources, finishTaskSources } from '../../support/task-sources'
import { notes, git } from '../../support/version-projects'

const test = taskTest().extend({
  seededRepoPath: async ({ projects }, provideFixture) => {
    for (const key of ['A', 'B'] as const) {
      git(
        projects[key],
        'remote',
        'add',
        'origin',
        `https://codehub.example.invalid/fixture/project-${key}.git`
      )
    }
    await provideFixture(projects.A)
  }
})
const title = '乙的独立议题'
const issue = 'https://codehub.example.invalid/fixture/project-B/issues/31'
const foreign = issue.replace('project-B', 'project-A')
const catalog = z.object({
  truncated: z.literal(false),
  worktrees: z.array(z.object({ id: z.string(), linkedItems: z.array(z.unknown()).optional() }))
})
async function links(page: Page, repo: string, tree: string) {
  const result = await page.evaluate(async (repo) => {
    const data = await window.api.runtime.call({
      method: 'worktree.list',
      params: { repo, limit: 1000 }
    })
    if (!data.ok) {
      throw new Error('主机未返回工作树清单')
    }
    return data.result
  }, repo)
  const entry = catalog.parse(result).worktrees.find((t) => t.id === tree)
  if (!entry) {
    throw new Error('主机工作树清单中找不到目标')
  }
  return entry.linkedItems ?? []
}

function row(page: Page, id: string) {
  return page.locator(`[data-worktree-sidebar] [role=option][data-worktree-id="${id}"]`)
}
async function edit(page: Page, id: string) {
  await row(page, id).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /编辑详情|Edit Details/i }).click()
  await expect(page.locator('[data-workspace-linked-items]')).toBeVisible()
}

const pending = '暂缺乙的远端身份时，粘贴甲的同号链接'
const reject = '恢复身份后再贴甲的链接，关闭重开'
const save = '粘贴乙的链接，选中并保存后重开'
test(
  'M146-03 · 仓库身份缺失时阻止关联，恢复后只保存本仓议题链接',
  notes(
    'M146',
    { 'link/pending': [pending, reject], 'link/refused': reject, 'link/link': save },
    '在乙的工作区详情中，先贴甲的链接，再贴乙的链接。',
    '两个本机 Git 仓都有 CodeHub 远端。首步在渲染进程临时移去乙的远端标识，然后从主机恢复。',
    '隔离主进程按原链接提供成功或跨仓拒绝响应，核对界面和主机落盘。未验证服务端校验、真实加载时序与系统剪贴板。',
    true
  ),
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    const { repoIds: ids } = await projectLinks(page, projects)
    const trees = await page.evaluate((ids) => {
      const s = window.__store!.getState()
      const main = (repo: string) => s.worktreesByRepo[repo].find((t) => t.isMainWorktree)!.id
      return { A: main(ids.A), B: main(ids.B) }
    }, ids)
    const service = await taskSources(electronApp, ids)
    const probe = await electronApp.evaluateHandle(
      ({ ipcMain }, { repo, issue, foreign, title }) => {
        const requests: string[] = []
        ipcMain.removeHandler('codehub:viewTask')
        ipcMain.handle(
          'codehub:viewTask',
          (_event, args: Parameters<CodeHubApi['viewTask']>[0]) => {
            if (args.repoId !== repo || args.iid !== 31 || args.kind !== 'issue') {
              throw new Error('查询目标错误')
            }
            requests.push(args.expectedUrl ?? '')
            if (args.expectedUrl === foreign) {
              throw new Error('CodeHub 任务链接与登记项目或请求条目不一致')
            }
            if (args.expectedUrl !== issue) {
              throw new Error('未按乙的完整链接读取')
            }
            return {
              iid: 31,
              title,
              description: title,
              state: 'opened',
              url: issue,
              author: null,
              assignees: [],
              reviewers: [],
              labels: [],
              sourceBranch: null,
              targetBranch: null
            }
          }
        )
        return requests
      },
      { repo: ids.B, issue, foreign, title }
    )
    const proof = await evidence(page, info)
    const field = page.locator('[data-workspace-linked-items]')
    const item = field.locator('[data-workspace-linked-item]')
    const input = field.getByPlaceholder(/搜索评审和任务|Search reviews and tasks/i)
    const tab = field.locator('[data-smart-name-mode="codehub"]')
    const valid = () =>
      page.evaluate(
        (id) => !!window.__store!.getState().repos.find((r) => r.id === id)?.gitRemoteIdentity,
        ids.B
      )
    const close = async () => {
      await field.locator('label').first().click()
      await page.keyboard.press('Escape')
      await expect(field).toBeHidden()
    }
    async function empty() {
      await expect(item).toHaveCount(0)
      expect(await links(page, ids.B, trees.B)).toEqual([])
      expect(await links(page, ids.A, trees.A)).toEqual([])
    }
    try {
      await expect.poll(valid).toBe(true)
      await proof.check(
        pending,
        '显示仓库标识加载提示，未写入两仓。',
        field,
        async () => {
          await page.evaluate(
            (id) =>
              window.__store!.setState((s) => ({
                repos: s.repos.map((r) => (r.id === id ? { ...r, gitRemoteIdentity: null } : r))
              })),
            ids.B
          )
          await edit(page, trees.B)
          await input.fill(foreign)
          const warning = field.getByText(/仓库标识仍在加载|Repository identity is still loading/i)
          await expect(warning).toBeVisible()
          await input.press('Enter')
          await expect(warning).toBeVisible()
          await empty()
          await close()
          await edit(page, trees.B)
          await empty()
          await input.fill(foreign)
          await expect(warning).toBeVisible()
          expect(await valid()).toBe(false)
          await empty()
          return warning.innerText()
        },
        ['M146/link/pending']
      )
      await proof.check(
        reject,
        '跨仓请求被拒绝，重开后乙没有新增关联，甲未变。',
        field,
        async () => {
          await close()
          await page.evaluate(() =>
            window.__store!.getState().fetchRepos({ runtimeEnvironmentId: null })
          )
          await expect.poll(valid).toBe(true)
          await edit(page, trees.B)
          await tab.click()
          await input.fill(foreign)
          await expect(field.getByText(/无法加载 CodeHub 议题|load CodeHub issues/i)).toBeVisible()
          expect(await probe.jsonValue()).toContain(foreign)
          await input.press('Enter')
          await expect(field.getByText(/无法加载 CodeHub 议题|load CodeHub issues/i)).toBeVisible()
          await expect(field.getByRole('option')).toHaveCount(0)
          await empty()
          await close()
          await edit(page, trees.B)
          await empty()
          return '已恢复乙的身份，甲的完整链接被拒绝。重开后两仓均无关联。'
        },
        ['M146/link/pending', 'M146/link/refused']
      )
      await proof.check(
        save,
        '乙只关联自己的第 31 号议题，重开后主机保存的编号和地址一致。',
        field,
        async () => {
          await tab.click()
          await input.fill(issue)
          const option = field.getByRole('option').filter({ hasText: title })
          await expect(option).toContainText('#31')
          expect(await probe.jsonValue()).toContain(issue)
          await option.click()
          await expect(item).toContainText(title)
          await page
            .getByRole('dialog', { name: /工作区详情|Workspace details/i })
            .getByRole('button', { name: /^(保存|Save)$/i })
            .click()
          await expect(field).toBeHidden()
          await expect
            .poll(() => links(page, ids.B, trees.B))
            .toEqual([
              expect.objectContaining({
                repoId: ids.B,
                provider: 'codehub',
                type: 'issue',
                number: 31,
                title,
                url: issue
              })
            ])
          expect(await links(page, ids.A, trees.A)).toEqual([])
          await edit(page, trees.B)
          await expect(item).toContainText(title)
          await expect(item).toContainText('#31')
          return `${await item.innerText()}，主机保存 ${issue}`
        },
        ['M146/link/link']
      )
    } finally {
      await probe.dispose()
      await proof.close()
      await finishTaskSources(service, info)
    }
  }
)

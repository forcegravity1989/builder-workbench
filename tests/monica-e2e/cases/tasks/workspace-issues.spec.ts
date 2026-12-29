import path from 'node:path'
import { z } from 'zod'
import type { Locator, Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { projectLinks } from '../../support/project-links'
import { taskTest, taskSources, finishTaskSources } from '../../support/task-sources'
import { blankTerminal, renameIssue, worktreeComposer } from '../../support/task-workspace'
import { notes, trees } from '../../support/version-projects'
import { ORCA_BROWSER_PARTITION } from '../../../../src/shared/browser/browser-session-partition'

const test = taskTest()
const title = 'needle CodeHub B Issue 0'
const issue = 'https://codehub.example.invalid/fixture/project-B/issues/31'
const setup = 'A 与 B 各有第 31 号议题。两个本机临时 Git 仓，隔离主进程提供任务数据。'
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

async function prepare(page: Page, projects: { A: string; B: string }) {
  await projectLinks(page, projects)
  return page.evaluate(
    async (base) => {
      const state = window.__store!.getState()
      function main(name: string) {
        const repo = state.repos.find((r) => r.displayName === name)!
        const tree = state.worktreesByRepo[repo.id].find((w) => w.isMainWorktree)!
        return { repo: repo.id, tree: tree.id }
      }
      const A = main('project-A'),
        B = main('project-B')
      await state.updateRepo(B.repo, { worktreeBasePath: base, externalWorktreeVisibility: 'show' })
      await state.updateSettingsOrThrow({ openLinksInApp: true })
      return { A, B }
    },
    path.join(path.dirname(projects.B), 'managed-B')
  )
}

function row(page: Page, id: string) {
  return page.locator(`[data-worktree-sidebar] [role=option][data-worktree-id="${id}"]`)
}
async function edit(page: Page, id: string) {
  await row(page, id).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /编辑详情|Edit Details/i }).click()
  await expect(page.locator('[data-workspace-linked-items]')).toBeVisible()
}
async function choose(
  scope: Locator,
  input: Locator,
  results: Locator,
  service: Awaited<ReturnType<typeof taskSources>>
) {
  const tab = scope.locator('[data-smart-name-mode="codehub"]')
  await tab.click()
  await expect(tab).toHaveAttribute('data-state', 'active')
  await input.fill('needle')
  const result = results.getByRole('option').filter({ hasText: title })
  await expect(result).toBeVisible()
  await expect(results.getByRole('option')).toHaveCount(1)
  await expect(result).toContainText('#31')
  const requests = await service.jsonValue()
  expect(requests.wrong).toEqual([])
  expect(requests.codehub).toContainEqual(
    expect.objectContaining({ search: 'needle', kind: 'issue' })
  )
  await result.click()
}
function match(repoId: string) {
  return [
    expect.objectContaining({
      provider: 'codehub',
      type: 'issue',
      repoId,
      number: 31,
      title,
      url: issue
    })
  ]
}

const search = '从 B 主工作区编辑详情，搜索并选中第 31 号议题'
const save = '保存后重开原工作区详情'
test(
  'M146-01 · 给已有工作区补关联 B 的议题，保存重开后仍指向 B',
  notes(
    'M146',
    { 'link/search': [search, save] },
    '从 B 工作区右键菜单编辑详情，在关联工作里选 CodeHub 搜索。',
    setup,
    '核对本仓搜索、保存和重开，未验粘贴、跨仓拒绝、身份未加载和真实服务。',
    true
  ),
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    const { A, B } = await prepare(page, projects)
    const service = await taskSources(electronApp, { A: A.repo, B: B.repo })
    const proof = await evidence(page, info)
    const field = page.locator('[data-workspace-linked-items]')
    const item = field.locator('[data-workspace-linked-item]')
    try {
      expect(await links(page, B.repo, B.tree)).toEqual([])
      expect(await links(page, A.repo, A.tree)).toEqual([])
      await proof.check(
        search,
        '只列出 B 的同号议题。选中后出现一条关联，主机尚未保存。',
        field,
        async () => {
          await edit(page, B.tree)
          await expect(item).toHaveCount(0)
          await choose(
            field,
            field.getByPlaceholder(/搜索评审和任务|Search reviews and tasks/i),
            field,
            service
          )
          await expect(item).toContainText(title)
          await expect(item).toContainText('#31')
          expect(await links(page, B.repo, B.tree)).toEqual([])
          return item.innerText()
        },
        ['M146/link/search']
      )
      await proof.check(
        save,
        'B 主工作区重新显示所选议题，主机读回 B 的网址，A 未增加关联。',
        field,
        async () => {
          await page
            .getByRole('dialog', { name: /工作区详情|Workspace details/i })
            .getByRole('button', { name: /^(保存|Save)$/i })
            .click()
          await expect(field).toBeHidden()
          await expect.poll(() => links(page, B.repo, B.tree)).toEqual(match(B.repo))
          expect(await links(page, A.repo, A.tree)).toEqual([])
          await edit(page, B.tree)
          await expect(item).toContainText(title)
          await expect(item).toContainText('#31')
          return `${await item.innerText()}，主机保存 ${issue}，A 无关联。`
        },
        ['M146/link/search']
      )
    } finally {
      await proof.close()
      await finishTaskSources(service, info)
    }
  }
)

const pick = '打开新工作区，选项目 B 并搜索 CodeHub 议题'
const create = '手填名称后创建工作树'
const open = '在新工作区详情中打开关联议题'
test(
  'M172-01 · 新建工作区时选择 B 的议题，手填名称并重新打开 B 的原链接',
  notes(
    'M172',
    { 'search/search': pick, 'search/open': [create, open], rename: create },
    '从侧栏新建工作区，改选 B 并关联议题，创建后从详情打开原网址。',
    `${setup}内置浏览器由本机响应目标网址。`,
    '核对仓库、名称、Git 工作树和浏览器首个目标文档。未访问真实服务。',
    true
  ),
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    const { A, B } = await prepare(page, projects)
    const service = await taskSources(electronApp, { A: A.repo, B: B.repo })
    const proof = await evidence(page, info)
    const dialog = worktreeComposer(page)
    const name = 'manual-b-task'
    const before = trees(projects.A)
    const active = () => page.evaluate(() => window.__store!.getState().activeWorktreeId)
    const probe = await electronApp.evaluateHandle(
      ({ session }, { partition, url }) => {
        const protocol = session.fromPartition(partition).protocol
        const hits: string[] = []
        protocol.handle('https', (request) => {
          if (request.url !== url) {
            return new Response('', { status: 404 })
          }
          hits.push(request.url)
          return new Response('<main>Project B Issue 31</main>', {
            headers: { 'content-type': 'text/html' }
          })
        })
        return { hits, close: () => protocol.unhandle('https') }
      },
      { partition: ORCA_BROWSER_PARTITION, url: issue }
    )
    try {
      expect(trees(projects.B)).toHaveLength(1)
      await proof.check(
        pick,
        '创建器仅显示 B 的匹配项，选择后保留议题编号和标题。',
        dialog,
        async () => {
          await page
            .locator('[data-sidebar-header-actions]')
            .getByRole('button', { name: /^(新工作区|新建工作区|New workspace)$/i })
            .click()
          await dialog.locator('input[data-project-combobox-root]').click()
          await page.getByRole('option', { name: /project-B/ }).click()
          await expect(dialog.locator('div[data-project-combobox-root]')).toContainText('project-B')
          await choose(
            dialog,
            dialog.locator('[data-workspace-name-input]'),
            page.locator('[data-workspace-source-suggestions]'),
            service
          )
          const pill = dialog.locator('[data-workspace-source-pill]')
          await expect(pill).toContainText(title)
          await expect(pill).toContainText('#31')
          return pill.innerText()
        },
        ['M172/search/search']
      )
      await proof.check(
        create,
        '侧栏保留手填名称，B 的新工作树关联原议题，A 不变。',
        page.locator('[data-worktree-sidebar]'),
        async () => {
          await blankTerminal(page, dialog)
          await renameIssue(dialog, name)
          await dialog.getByRole('button', { name: /^(创建工作树|Create worktree)$/i }).click()
          await expect(dialog).toBeHidden({ timeout: 30000 })
          await expect.poll(active, { timeout: 30000 }).not.toBe(A.tree)
          await expect
            .poll(async () =>
              page.evaluate(
                (repo) =>
                  window
                    .__store!.getState()
                    .worktreesByRepo[repo]?.some(
                      (t) =>
                        !t.isMainWorktree && t.id === window.__store!.getState().activeWorktreeId
                    ),
                B.repo
              )
            )
            .toBe(true)
          const id = (await active())!
          const label = row(page, id).locator('[data-worktree-title-inline-rename]')
          await expect(label).toBeVisible()
          await expect(label).toHaveText(name)
          expect(trees(projects.A)).toEqual(before)
          expect(trees(projects.B)).toHaveLength(2)
          await expect.poll(() => links(page, B.repo, id)).toEqual(match(B.repo))
          return `${await label.innerText()}，B 新增工作树，主机读回 ${issue}`
        },
        ['M172/search/open', 'M172/rename']
      )
      const web = page.locator('[data-browser-overlay-tab-id]:visible webview:visible')
      await proof.check(
        open,
        '原链接进入 B 的第 31 号议题页面，地址和正文相符。',
        web,
        async () => {
          await edit(page, (await active())!)
          const item = page
            .locator('[data-workspace-linked-items] [data-workspace-linked-item]')
            .filter({ hasText: title })
          expect(await probe.evaluate((p) => p.hits)).toEqual([])
          await item.getByRole('button', { name: /^(打开 |Open )/i }).click()
          await expect.poll(() => probe.evaluate((p) => p.hits)).toEqual([issue])
          await expect
            .poll(() =>
              web.evaluate((guest: Electron.WebviewTag) =>
                guest.executeJavaScript('document.querySelector("main")?.innerText')
              )
            )
            .toBe('Project B Issue 31')
          const details = page.getByRole('dialog', { name: /工作区详情|Workspace details/i })
          if (await details.isVisible()) {
            await details.getByRole('button', { name: /^(取消|Cancel)$/i }).click()
          }
          await expect(details).toBeHidden()
          const actual = await web.evaluate((guest: Electron.WebviewTag) => guest.getURL())
          expect(actual).toBe(issue)
          return `${actual}，Project B Issue 31`
        },
        ['M172/search/open']
      )
    } finally {
      await probe.evaluate((p) => p.close())
      await probe.dispose()
      await proof.close()
      await finishTaskSources(service, info)
    }
  }
)

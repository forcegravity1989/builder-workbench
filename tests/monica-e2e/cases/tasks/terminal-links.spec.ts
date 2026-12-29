import { waitForActivePanePtyId } from '../../../e2e/terminal/input/terminal'
import { waitForActivePaneHookDescriptor } from '../../../e2e/terminal/input/terminal-active-pane'
import {
  getTerminalContentForPtyId,
  waitForPtyShellEcho
} from '../../../e2e/terminal/lifecycle/terminal-pty-readiness'
import { blankTerminal, renameIssue, worktreeComposer } from '../../support/task-workspace'
import path from 'node:path'
import type { Page } from '@playwright/test'
import type { CodeHubApi } from '../../../../src/shared/codehub-api'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { terminalLinks } from '../../support/terminal-links'
import { evidence } from '../../support/evidence'
import { taskTest, taskSources, finishTaskSources } from '../../support/task-sources'
import { projectLinks } from '../../support/project-links'
import { notes, trees } from '../../support/version-projects'

const test = taskTest()
const base = 'https://codehub.example.invalid/fixture/project-B/'
const web = `${base}docs/31`
const mr = `${base}merge_requests/31`
const issue = `${base}issues/31`
const title = '修复任务栏显示异常'

async function installDetails(app: Parameters<typeof taskSources>[0], repo: string) {
  return app.evaluateHandle(
    ({ ipcMain }, { repo, title, mr, issue }) => {
      const calls: Parameters<CodeHubApi['viewTask']>[0][] = []
      ipcMain.removeHandler('codehub:listComments')
      ipcMain.handle('codehub:listComments', () => [])
      ipcMain.removeHandler('codehub:viewTask')
      ipcMain.handle('codehub:viewTask', (_event, args: Parameters<CodeHubApi['viewTask']>[0]) => {
        calls.push(args)
        if (args.repoId !== repo || args.iid !== 31) {
          throw new Error('任务请求未指向 B 的第 31 号任务')
        }
        const review = args.kind === 'mr'
        return {
          iid: 31,
          title: review ? '任务栏修复评审' : title,
          description: review ? '项目乙的合并请求正文' : '项目乙的议题正文',
          state: 'opened',
          url: review ? mr : issue,
          author: null,
          assignees: [],
          reviewers: [],
          labels: [],
          sourceBranch: review ? 'fix' : null,
          targetBranch: review ? 'main' : null
        }
      })
      return calls
    },
    { repo, title, mr, issue }
  )
}

async function register(page: Page, projects: { A: string; B: string }) {
  await projectLinks(page, projects)
  return page.evaluate(async (projects) => {
    const repos = await window.api.repos.list()
    return {
      A: repos.find((repo) => repo.path === projects.A)!.id,
      B: repos.find((repo) => repo.path === projects.B)!.id
    }
  }, projects)
}

const plain = '单击终端中的文档链接'
const menu = '单击同一仓库的合并请求链接'
const open = '关闭菜单后按住 Alt 或 Option 单击合并请求'

test(
  'M076-01 · 终端单击网页与合并请求显示不同操作，按住 Alt 或 Option 直达 B 的评审',
  notes(
    'M076',
    { 'menu/web': plain, 'menu/newTab': plain, 'menu/task': menu, 'direct/codehub': open },
    '在 A 的终端打开 B 的链接，先比较菜单再直达评审。',
    '隔离工作台，单击显示操作，终端输出两行网址。主进程提供同号任务数据。',
    '只验主窗口的 CodeHub 合并请求和普通网页菜单，未验 GitHub、普通网页的组合键或真实服务。',
    true
  ),
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    const repoIds = await register(page, projects)
    const service = await taskSources(electronApp, repoIds)
    const details = await installDetails(electronApp, repoIds.B)
    const proof = await evidence(page, info)
    try {
      const click = await terminalLinks(page, [web, mr])
      const popover = page.locator('[data-link-action-popover]')
      const target = popover.locator('[data-terminal-link-destination]')
      const labels = popover.locator('button span[title]')
      const task = popover.getByRole('button', { name: /在任务中打开|Open in Task/i })
      await proof.check(
        plain,
        '只有两种浏览器操作，没有任务和额外的新标签选项。',
        popover,
        async () => {
          await click(web)
          await expect(target).toHaveAttribute('title', web)
          await expect(labels).toHaveCount(2)
          await expect(labels.filter({ hasText: /系统浏览器|System Browser/i })).toBeVisible()
          await expect(
            labels.filter({ hasText: /^(Orca|Monica) ?(浏览器|Browser)$/i })
          ).toBeVisible()
          await expect(task).toHaveCount(0)
          return (await labels.allTextContents()).join('、')
        },
        ['M076/menu/web', 'M076/menu/newTab']
      )
      await proof.check(
        menu,
        '在任务中打开一行显示本机快捷键，尚未读取详情。',
        popover,
        async () => {
          await page.keyboard.press('Escape')
          await expect(popover).toBeHidden()
          await click(mr)
          await expect(target).toHaveAttribute('title', mr)
          await expect(task).toBeVisible()
          await expect(task).toContainText(
            process.platform === 'darwin' ? /⌥\s*Click/ : /Alt\s*\+\s*Click/
          )
          expect(await details.jsonValue()).toEqual([])
          return task.innerText()
        },
        ['M076/menu/task']
      )
      const body = page.getByText('项目乙的合并请求正文', { exact: true })
      await proof.check(
        open,
        '直接显示 B 第 31 号合并请求正文，菜单不再弹出。',
        body,
        async () => {
          await page.keyboard.press('Escape')
          await expect(popover).toBeHidden()
          await click(mr, true)
          await expect(body).toBeVisible()
          await expect(popover).toBeHidden()
          const [request] = await details.jsonValue()
          expect(request).toMatchObject({ repoId: repoIds.B, iid: 31, kind: 'mr', expectedUrl: mr })
          return `${request.expectedUrl}，${await body.innerText()}`
        },
        ['M076/direct/codehub']
      )
    } finally {
      await proof.close()
      await details.dispose()
      await finishTaskSources(service, info)
    }
  }
)

for (const manual of [false, true]) {
  const create = manual
    ? '从 B 议题详情开工，在高级设置中手填 issue-31 后创建'
    : '从项目 B 的纯中文议题详情按默认值创建工作区'
  const check = '核对新工作区的侧栏标题和 Git 分支'
  const name = manual ? 'issue-31' : `#31 ${title}`
  test(
    manual
      ? 'M077-02 · 在议题详情开工时手填 issue-31，侧栏保留手填名'
      : 'M077-01 · 从 CodeHub 纯中文议题开工，侧栏保留完整标题，空白终端不执行议题文本',
    notes(
      'M077',
      manual
        ? { 'manual/codehub': [create, check] }
        : {
            'context/codehub': create,
            'title/codehub': check,
            command: '检查新工作区空白终端并执行回显探针'
          },
      manual
        ? '从未关联过的 B 议题开工，先清空建议名称，再手填与默认短名相同的名称。'
        : '从 A 的终端进入 B 的议题详情，保留建议名称创建工作树，查看新终端。',
      '双项目均为临时 Git 仓，无自定义议题命令，主进程提供第 31 号议题。',
      manual
        ? '只验 CodeHub 手填名和分支，未验 GitHub 或真实服务。'
        : '核对默认名称、分支、任务上下文和终端启动至探针回显期间的内容。未验 GitHub、配置命令或真实服务。',
      true
    ),
    async ({ electronApp, workbenchPage: page, projects }, info) => {
      const ids = await register(page, projects)
      const service = await taskSources(electronApp, ids)
      const details = await installDetails(electronApp, ids.B)
      const proof = await evidence(page, info)
      try {
        await page.evaluate(
          async ({ id, base }) => {
            await window.__store!.getState().updateRepo(id, {
              externalWorktreeVisibility: 'show',
              worktreeBasePath: base
            })
          },
          { id: ids.B, base: path.join(path.dirname(projects.B), 'managed-B') }
        )
        const command = await page.evaluate(
          (repoId) => window.api.hooks.readIssueCommand({ repoId, hostId: 'local' }),
          ids.B
        )
        expect(command.status).not.toBe('error')
        expect(command).toMatchObject({ source: 'none', effectiveContent: null })
        const original = trees(projects.A)
        expect(trees(projects.B)).toHaveLength(1)
        const click = await terminalLinks(page, [issue])
        await click(issue, true)
        await expect(page.getByText('项目乙的议题正文', { exact: true })).toBeVisible()
        await expect(page.getByRole('heading', { name: title })).toBeVisible()
        const sidebar = page.locator('[data-worktree-sidebar]')
        const active = () =>
          page.evaluate(() => {
            const state = window.__store!.getState()
            const tree = state.allWorktrees().find((t) => t.id === state.activeWorktreeId)
            return (
              tree && {
                id: tree.id,
                repo: tree.repoId,
                main: tree.isMainWorktree,
                link: tree.linkedWorkItem,
                source: tree.linkedTaskSourceContext
              }
            )
          })
        await proof.check(
          create,
          'B 新增工作区，关联 B 的第 31 号议题与任务来源，A 的工作树不变。',
          sidebar,
          async () => {
            await page
              .getByRole('button', { name: /从 Issue 启动工作区|Start workspace from issue/i })
              .click()
            const dialog = worktreeComposer(page)
            await expect(dialog.locator('[data-workspace-source-pill]')).toContainText(title)
            await blankTerminal(page, dialog)
            if (manual) {
              await renameIssue(dialog, name)
            }
            await dialog.getByRole('button', { name: /^(创建工作树|Create worktree)$/i }).click()
            await expect(dialog).toBeHidden({ timeout: 30000 })
            await expect.poll(active, { timeout: 30000 }).toMatchObject({
              repo: ids.B,
              main: false,
              link: {
                provider: 'codehub',
                repoId: ids.B,
                number: 31,
                type: 'issue',
                title,
                url: issue
              },
              source: {
                provider: 'codehub',
                hostId: 'local',
                repoId: ids.B,
                providerIdentity: {
                  provider: 'codehub',
                  host: 'codehub.example.invalid',
                  project: 'fixture/project-B'
                }
              }
            })
            expect(trees(projects.B)).toHaveLength(2)
            expect(trees(projects.A)).toEqual(original)
            return `A 工作树未变，B 新增一个工作区，来源为本机 CodeHub，关联 ${(await active())!.link!.url}`
          },
          manual ? ['M077/manual/codehub'] : ['M077/context/codehub']
        )
        const row = sidebar.locator(`[role=option][data-worktree-id="${(await active())!.id}"]`)
        await proof.check(
          check,
          `侧栏显示「${name}」，Git 分支短名为 issue-31。`,
          row,
          async () => {
            const label = row.locator('[data-worktree-title-inline-rename]')
            await expect(label).toBeVisible()
            await expect(label).toHaveText(name)
            const branch = trees(projects.B)[1].branch
            expect(branch).toMatch(/(^|\/)issue-31$/)
            return `${await label.innerText()}，分支短名 ${branch!.split('/').at(-1)}`
          },
          [manual ? 'M077/manual/codehub' : 'M077/title/codehub']
        )
        if (!manual) {
          const pane = page
            .locator('[data-terminal-overlay-tab-id]:visible')
            .locator('.xterm-screen:visible')
          await proof.check(
            '检查新工作区空白终端并执行回显探针',
            '终端属于新工作区，能执行探针，启动到回显时未出现议题标题、正文或网址。',
            pane,
            async () => {
              const descriptor = await waitForActivePaneHookDescriptor(page)
              expect(descriptor.worktreeId).toBe((await active())!.id)
              const pty = await waitForActivePanePtyId(page)
              const read = () => getTerminalContentForPtyId(page, pty, 100000)
              const before = await read()
              await waitForPtyShellEcho(page, pty, 30000)
              const output = await read()
              expect(output.length).toBeGreaterThan(0)
              expect(await waitForActivePanePtyId(page)).toBe(pty)
              for (const token of [title, '项目乙的议题正文', issue]) {
                expect((before + output).includes(token), '终端不应收到议题内容').toBe(false)
              }
              return '主进程读回无议题命令。新工作区同一终端执行了回显探针，未检出议题标题、正文和网址。'
            },
            ['M077/command']
          )
        }
      } finally {
        await proof.close()
        await details.dispose()
        await finishTaskSources(service, info)
      }
    }
  )
}

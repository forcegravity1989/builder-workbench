import path from 'node:path'
import type { Page } from '@playwright/test'
import type { CodeHubApi } from '../../../../src/shared/codehub-api'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../../e2e/terminal/input/terminal-active-pane'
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

async function terminalLinks(page: Page, urls: string[]) {
  await ensureTerminalVisible(page)
  const { paneKey } = await waitForActivePaneHookDescriptor(page)
  const [tab] = paneKey.split(':')
  await page.evaluate(
    async ({ tab, urls }) => {
      await window.__store!.getState().updateSettingsOrThrow({
        openLinksInApp: false,
        terminalLinkClickBehavior: 'actions'
      })
      const term = window.__paneManagers!.get(tab)!.getActivePane()!.terminal
      await new Promise<void>((resolve) => term.write(`\r\n${urls.join('\r\n')}\r\n`, resolve))
    },
    { tab, urls }
  )
  const click = async (url: string, alt = false) => {
    const position = await page.evaluate(
      ({ tab, url }) => {
        const term = window.__paneManagers!.get(tab)!.getActivePane()!.terminal
        const screen = term.element!.querySelector('.xterm-screen')!.getBoundingClientRect()
        const buffer = term.buffer.active
        for (let row = 0; row < term.rows; row++) {
          if (buffer.getLine(buffer.viewportY + row)?.translateToString(true) === url) {
            return {
              x: screen.left + (screen.width * 10.5) / term.cols,
              y: screen.top + (screen.height * (row + 0.5)) / term.rows
            }
          }
        }
        throw new Error('终端可见区域内缺少完整网址')
      },
      { tab, url }
    )
    if (alt) {
      await page.keyboard.down('Alt')
    }
    try {
      await page.mouse.click(position.x, position.y)
    } finally {
      if (alt) {
        await page.keyboard.up('Alt')
      }
    }
  }

  return click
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

const create = '从项目 B 的纯中文议题详情按默认值创建工作区'
const check = '核对新工作区的侧栏标题和 Git 分支'
test(
  'M077-01 · 从 CodeHub 纯中文议题开工，工作区关联 B 的议题并保留完整标题',
  notes(
    'M077',
    { 'context/codehub': create, 'title/codehub': check },
    '从 A 的终端进入 B 的议题详情，按默认名称创建工作区。',
    '双项目均为临时 Git 仓，无自定义议题命令，主进程提供第 31 号议题。',
    '核对默认名称、分支短名和任务上下文，未验手填名称、GitHub、终端输入或真实服务。',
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
          const dialog = page
            .getByRole('dialog')
            .filter({ has: page.locator('[data-workspace-name-input]') })
          await dialog.getByRole('button', { name: /创建工作区|Create workspace/i }).click()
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
        ['M077/context/codehub']
      )
      const row = sidebar.locator(`[role=option][data-worktree-id="${(await active())!.id}"]`)
      await proof.check(
        check,
        '侧栏显示编号和完整中文标题，Git 分支短名为 issue-31。',
        row,
        async () => {
          const label = row.getByText(`#31 ${title}`, { exact: true })
          await expect(label).toBeVisible()
          const branch = trees(projects.B)[1].branch
          expect(branch).toMatch(/(^|\/)issue-31$/)
          return `${await label.innerText()}，分支短名 ${branch!.split('/').at(-1)}`
        },
        ['M077/title/codehub']
      )
    } finally {
      await proof.close()
      await details.dispose()
      await finishTaskSources(service, info)
    }
  }
)

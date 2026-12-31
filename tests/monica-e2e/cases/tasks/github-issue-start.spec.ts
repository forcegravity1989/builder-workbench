import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import {
  claudeTranscriptLines,
  enableNativeChatSetting,
  seedClaudeProviderSession,
  toggleTerminalTabToChatView
} from '../../../e2e/agents/session-fixtures/native-chat-transcript-fixture'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../../e2e/terminal/input/terminal-active-pane'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { projectLinks } from '../../support/project-links'
import { taskTest, taskSources, finishTaskSources } from '../../support/task-sources'
import { terminalLinks } from '../../support/terminal-links'
import { blankTerminal, renameIssue, worktreeComposer } from '../../support/task-workspace'
import { trees } from '../../support/version-projects'

const test = taskTest()
const issue = 'https://github.com/monica-fixture/project-A/issues/42'
const title = '修复项目筛选异常'
const body = '项目甲的第四十二号议题正文'

const inspect = '比对侧栏标题、关联议题和 Git 工作树'

// The same branch short name must be free and the issue unattached on both runs.
for (const manual of [false, true]) {
  const direct = manual
    ? '在聊天中点 GitHub 议题链接并选择在任务中打开'
    : '在终端按住 Alt 或 Option 单击 GitHub 议题链接'
  const create = manual
    ? '在议题详情开工，手填 issue-42，不指定分支名并创建'
    : '在议题详情开工，按默认名称创建工作区'
  const name = manual ? 'issue-42' : `#42 ${title}`
  const check = manual ? 'manual/github' : 'title/github'
  const caption = manual
    ? 'M077-04 · 从聊天打开 GitHub 议题开工，保留手填的 issue-42'
    : 'M077-03 · 从终端直达 GitHub 议题开工，侧栏保留中文标题，分支短名为 issue-42'
  test(
    caption,
    {
      annotation: [
        ...(manual
          ? pointNotes(
              'M077',
              { 'manual/github': [create, inspect] },
              { M171: { 'open/github': direct } }
            )
          : pointNotes(
              'M077',
              { 'context/github': [create, inspect], 'title/github': inspect },
              { M076: { 'direct/github': direct } }
            )),
        { type: '环境', description: '双项目' },
        { type: '场景', description: `${direct}，从未绑定的议题创建工作区，启动空白终端。` },
        {
          type: '前提',
          description: '本地 Git 仓 A 和 B，隔离主进程提供 A 的纯中文标题议题，未设置议题命令。'
        },
        {
          type: '范围',
          description: '核对任务详情、新工作区、来源与分支。拦截外部浏览器请求，不连接真实 GitHub。'
        }
      ]
    },
    async ({ electronApp, workbenchPage: page, projects }, info) => {
      const { repoIds } = await projectLinks(page, projects)
      const source = await taskSources(electronApp, repoIds)
      const calls = await electronApp.evaluateHandle(
        ({ ipcMain }, { issue, title, body, id }) => {
          const counts = { external: 0, lookup: 0, details: 0 }
          const item = {
            id: 'issue-42',
            type: 'issue',
            number: 42,
            title,
            url: issue,
            state: 'open',
            labels: [],
            author: null,
            updatedAt: new Date().toISOString()
          }
          for (const channel of [
            'gh:workItemByOwnerRepo',
            'gh:workItemDetails',
            'gh:workItem',
            'shell:openUrl'
          ]) {
            ipcMain.removeHandler(channel)
          }
          ipcMain.handle('shell:openUrl', () => {
            counts.external++
          })
          type Lookup = {
            repoId: string
            number: number
            type: string
            owner?: string
            repo?: string
            preview?: boolean
          }
          const matches = (args: Lookup) =>
            args.repoId === id && args.number === 42 && args.type === 'issue'
          ipcMain.handle('gh:workItemByOwnerRepo', (_event, args: Lookup) => {
            if (!matches(args) || args.owner !== 'monica-fixture' || args.repo !== 'project-A') {
              return null
            }
            if (!args.preview) {
              counts.lookup++
            }
            return item
          })
          ipcMain.handle('gh:workItem', (_event, args: Lookup) => (matches(args) ? item : null))
          ipcMain.handle('gh:workItemDetails', (_event, args: Lookup) => {
            if (!matches(args)) {
              return null
            }
            counts.details++
            return { item, body, comments: [] }
          })
          return counts
        },
        { issue, title, body, id: repoIds.A }
      )
      const proof = await evidence(page, info)
      try {
        await page.evaluate(
          ({ id, base }) =>
            window
              .__store!.getState()
              .updateRepo(id, { externalWorktreeVisibility: 'show', worktreeBasePath: base }),
          { id: repoIds.A, base: path.join(path.dirname(projects.A), 'managed-A') }
        )
        expect(
          await page.evaluate(
            (repoId) => window.api.hooks.readIssueCommand({ repoId, hostId: 'local' }),
            repoIds.A
          )
        ).toMatchObject({ source: 'none', effectiveContent: null })
        const other = trees(projects.B)
        expect(trees(projects.A)).toHaveLength(1)
        const click = manual ? null : await terminalLinks(page, [issue])
        const heading = page.locator('h1').filter({ hasText: title })
        await proof.check(
          direct,
          '看到 A 的纯中文标题和正文，没有残留操作菜单或外部浏览器请求。',
          heading,
          async () => {
            if (click) {
              await click(issue, true)
            } else {
              await ensureTerminalVisible(page)
              const { paneKey, worktreeId } = await waitForActivePaneHookDescriptor(page)
              const [tabId] = paneKey.split(':')
              const sessionId = randomUUID()
              const transcriptPath = path.join(projects.A, `${sessionId}.jsonl`)
              await writeFile(
                transcriptPath,
                claudeTranscriptLines({
                  sessionId,
                  userText: '查看项目甲的议题。',
                  assistantText: `[甲的议题](${issue}?view=all#issuecomment-8)`
                }),
                { flag: 'wx' }
              )
              await enableNativeChatSetting(page)
              await page.evaluate(() =>
                window.__store!.getState().updateSettingsOrThrow({
                  openLinksInApp: false,
                  terminalLinkClickBehavior: 'actions'
                })
              )
              await seedClaudeProviderSession(page, {
                paneKey,
                worktreeId,
                sessionId,
                transcriptPath
              })
              await toggleTerminalTabToChatView(page, { tabId, worktreeId })
              const link = page
                .locator(`[data-terminal-overlay-tab-id="${tabId}"] [data-native-chat-window] a`)
                .filter({ hasText: '甲的议题' })
              await expect(link).toBeVisible({ timeout: 30000 })
              await link.click()
              await page
                .locator('[data-link-action-popover] button span[title]')
                .filter({ hasText: /^(在任务中打开|Open in Task)$/i })
                .click()
            }
            await expect(heading).toBeVisible()
            await expect(page.getByText(body, { exact: true })).toBeVisible()
            await expect(page.locator('[data-link-action-popover]')).toBeHidden()
            const reads = await calls.jsonValue()
            expect(reads.lookup).toBeGreaterThan(0)
            expect(reads.details).toBeGreaterThan(0)
            expect(reads.external).toBe(0)
            return `${await heading.innerText()}，详情读取 ${reads.details} 次，外部打开 0 次。`
          },
          manual ? ['M171/open/github'] : ['M076/direct/github']
        )
        const active = () =>
          page.evaluate(() => {
            const state = window.__store!.getState()
            const tree = state.allWorktrees().find((w) => w.id === state.activeWorktreeId)
            return (
              tree && {
                repo: tree.repoId,
                main: tree.isMainWorktree,
                id: tree.id,
                issue: tree.linkedIssue,
                source: tree.linkedTaskSourceContext,
                path: tree.path
              }
            )
          })
        const sidebar = page.locator('[data-worktree-sidebar]')
        const context = manual ? [`M077/${check}`] : ['M077/context/github']
        await proof.check(
          create,
          '创建器带入原题，创建后活动工作树属于 A，来源为本机 GitHub 第 42 号议题。',
          sidebar,
          async () => {
            await page.getByRole('button', { name: /^(启动工作区|Start workspace)$/i }).click()
            const dialog = worktreeComposer(page)
            await expect(dialog.locator('[data-workspace-source-pill]')).toContainText(title)
            await blankTerminal(page, dialog)
            if (manual) {
              await renameIssue(dialog, name)
              // Issue selections normally omit the optional branch override in Advanced.
              const override = dialog.getByRole('textbox', {
                name: /^(分支|新分支名称|Branch|New branch name)$/i
              })
              const placeholder = dialog.getByPlaceholder(/^(自动|自动命名|Auto|Automatic name)$/i)
              await ((await override.count()) > 0
                ? expect(override).toHaveValue('')
                : expect(placeholder).toHaveCount(0))
            }
            await dialog.getByRole('button', { name: /^(创建工作树|Create worktree)$/i }).click()
            await expect(dialog).toBeHidden({ timeout: 30000 })
            await expect.poll(active, { timeout: 30000 }).toMatchObject({
              repo: repoIds.A,
              main: false,
              issue: 42,
              source: {
                provider: 'github',
                repoId: repoIds.A,
                hostId: 'local',
                providerIdentity: { provider: 'github', owner: 'monica-fixture', repo: 'project-A' }
              }
            })
            return `本机 A 新工作区，GitHub 议题 #${(await active())!.issue}`
          },
          context
        )
        const tree = (await active())!
        const label = sidebar.locator(
          `[role=option][data-worktree-id="${tree.id}"] [data-worktree-title-inline-rename]`
        )
        await proof.check(
          inspect,
          `侧栏显示「${name}」，Git 分支短名为 issue-42，B 没有新增工作树。`,
          label,
          async () => {
            await expect(label).toBeVisible()
            await expect(label).toHaveText(name)
            const list = trees(projects.A)
            expect(list).toHaveLength(2)
            const created = list.find((row) => path.relative(row.dir, tree.path) === '')
            expect(created?.branch).toMatch(/(^|\/)issue-42$/)
            expect(trees(projects.B)).toEqual(other)
            expect((await calls.jsonValue()).external).toBe(0)
            return `${await label.innerText()}，Git 分支短名 ${created!
              .branch!.split('/')
              .at(-1)}，B 未变。`
          },
          manual ? context : [...context, `M077/${check}`]
        )
      } finally {
        await proof.close()
        await calls.dispose()
        await finishTaskSources(source, info)
      }
    }
  )
}

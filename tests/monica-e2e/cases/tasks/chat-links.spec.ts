import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { CodeHubApi } from '../../../../src/shared/codehub-api'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import {
  claudeTranscriptLines,
  enableNativeChatSetting,
  seedClaudeProviderSession,
  toggleTerminalTabToChatView
} from '../../../e2e/agents/session-fixtures/native-chat-transcript-fixture'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../../e2e/terminal/input/terminal-active-pane'
import { evidence } from '../../support/evidence'
import { taskTest, taskSources, finishTaskSources } from '../../support/task-sources'
import { projectLinks } from '../../support/project-links'
import { notes } from '../../support/version-projects'

const test = taskTest()
const base = 'https://codehub.example.invalid/fixture/'
const doc = `${base}project-B/docs/31`
const missing = `${base}unregistered/issues/31`
const issue = `${base}project-B/issues/31?view=all#note_59`
const reviewUrl = `${base}project-B/merge_requests/31`
const reviewBody = '项目 B 同号合并请求的正文'
const review = '回到原聊天，打开同号的合并请求'
const choose = '在原聊天依次点普通文档和 B 的议题链接'
const browser = '选择系统浏览器打开带评论定位的议题'
const unknown = '点未接入仓库的同号议题，选择在任务中打开'
const details = '从聊天打开 B 的第 31 号议题详情'
const marker = '仅来自项目 B 的议题正文'

test(
  'M171-01 · 从聊天查看同号议题和评审，分别打开对应详情，原网址保留评论位置',
  notes(
    'M171',
    {
      'open/external': [choose, browser],
      'open/unknown': unknown,
      'open/issue': [choose, details],
      'open/mr': review
    },
    '在同一条聊天中区分文档、未接入项目和同号议题与合并请求。',
    '隔离工作台回放聊天，A、B 各有同号议题。单击显示操作。主进程提供本地任务数据并记录系统浏览器请求。',
    '核对 CodeHub 详情和送到主进程的原网址。未启动外部浏览器，未访问真实服务，未验 GitHub 和切走后的迟到响应。',
    true
  ),
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    const { repoIds: ids } = await projectLinks(page, projects)
    const service = await taskSources(electronApp, ids)
    // These handlers live only in the disposable test process. Never launch a system browser.
    const probe = await electronApp.evaluateHandle(
      ({ ipcMain }, { marker, issue, repo, reviewBody, reviewUrl }) => {
        const calls: {
          urls: string[]
          details: Parameters<CodeHubApi['viewTask']>[0][]
        } = { urls: [], details: [] }
        ipcMain.removeHandler('shell:openUrl')
        ipcMain.handle('shell:openUrl', (_event, url: string) => {
          calls.urls.push(url)
        })
        ipcMain.removeHandler('codehub:listComments')
        ipcMain.handle('codehub:listComments', () => [])
        ipcMain.removeHandler('codehub:viewTask')
        ipcMain.handle(
          'codehub:viewTask',
          (_event, args: Parameters<CodeHubApi['viewTask']>[0]) => {
            calls.details.push(args)
            if (args.repoId !== repo || args.iid !== 31) {
              throw new Error('请求没有指向 B 的第 31 号任务')
            }
            const isReview = args.kind === 'mr'
            return {
              iid: 31,
              title: isReview ? '同号评审' : 'needle CodeHub B Issue 0',
              description: isReview ? reviewBody : marker,
              state: 'opened',
              url: isReview ? reviewUrl : issue.split('?')[0],
              author: null,
              assignees: [],
              reviewers: [],
              labels: [],
              sourceBranch: isReview ? 'fix' : null,
              targetBranch: isReview ? 'main' : null
            }
          }
        )
        return calls
      },
      { marker, issue, repo: ids.B, reviewBody, reviewUrl }
    )
    try {
      await ensureTerminalVisible(page)
      const { paneKey, worktreeId } = await waitForActivePaneHookDescriptor(page)
      const [tabId] = paneKey.split(':')
      const sessionId = randomUUID()
      const transcriptPath = path.join(projects.A, `${sessionId}.jsonl`)
      await writeFile(
        transcriptPath,
        claudeTranscriptLines({
          sessionId,
          userText: '请列出任务及参考文档。',
          assistantText: `[普通文档](${doc}) · [未接入仓库](${missing}) · [项目 B 议题](${issue}) · [项目 B 评审](${reviewUrl})`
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
      await seedClaudeProviderSession(page, { paneKey, worktreeId, sessionId, transcriptPath })
      await toggleTerminalTabToChatView(page, { tabId, worktreeId })
      const chat = page.locator(
        `[data-terminal-overlay-tab-id="${tabId}"] [data-native-chat-window]`
      )
      const link = (name: string) => chat.locator('a').filter({ hasText: name })
      await expect(link('普通文档')).toBeVisible({ timeout: 30_000 })
      const menu = page.locator('[data-link-action-popover]')
      const actions = menu.locator('button span[title]')
      const task = actions.filter({ hasText: /^(在任务中打开|Open in Task)$/i })
      const system = actions.filter({ hasText: /^(系统浏览器|System Browser)$/i })
      async function open(name: string, url: string) {
        await link(name).click()
        await expect(menu.locator('[data-terminal-link-destination]')).toHaveAttribute('title', url)
        await expect(system).toBeVisible()
      }
      const warning = page
        .locator('[data-sonner-toast]')
        .filter({ hasText: 'fixture/unregistered' })
      const body = page.getByText(marker, { exact: true })
      const verifyRequests = async (kind: 'issue' | 'mr', url: string, start = 0) => {
        const calls = await probe.jsonValue()
        expect(calls.urls).toEqual([issue])
        const batch = calls.details.slice(start)
        expect(batch.length).toBeGreaterThan(0)
        // Link navigation sends the original URL. The detail page refreshes by repo, kind and number.
        expect(batch[0].expectedUrl).toBe(url)
        for (const request of batch) {
          expect(request).toMatchObject({ repoId: ids.B, kind, iid: 31 })
          if (request.expectedUrl !== undefined) {
            expect(request.expectedUrl).toBe(url)
          }
        }
        return batch[0].iid
      }
      const proof = await evidence(page, info)
      try {
        await proof.check(
          choose,
          '同站两个链接都有浏览器选项，只有议题有任务入口。',
          menu,
          async () => {
            await open('普通文档', doc)
            await expect(task).toHaveCount(0)
            const plain = await actions.allTextContents()
            await page.keyboard.press('Escape')
            await expect(menu).toBeHidden()
            await open('项目 B 议题', issue)
            await expect(task).toBeVisible()
            expect(await probe.jsonValue()).toEqual({ urls: [], details: [] })
            return `文档选项为「${plain.join('、')}」，议题选项为「${(await actions.allTextContents()).join('、')}」。`
          },
          ['M171/open/external', 'M171/open/issue']
        )
        await proof.check(
          browser,
          '主进程只收到一次原网址，保留查询参数和评论位置，聊天仍可见。',
          link('项目 B 议题'),
          async () => {
            await system.click()
            await expect(menu).toBeHidden()
            await expect.poll(() => probe.jsonValue()).toEqual({ urls: [issue], details: [] })
            await expect(link('项目 B 议题')).toBeVisible()
            return `浏览器请求为 ${(await probe.jsonValue()).urls[0]}，未读取任务详情。`
          },
          ['M171/open/external']
        )
        await proof.check(
          unknown,
          '提示先添加对应仓库，仍停留在原聊天，未读取同号的 B 议题。',
          warning,
          async () => {
            await open('未接入仓库', missing)
            await task.click()
            await expect(warning).toContainText('请先添加项目')
            await expect(link('项目 B 议题')).toBeVisible()
            expect(await probe.jsonValue()).toEqual({ urls: [issue], details: [] })
            return warning.innerText()
          },
          ['M171/open/unknown']
        )
        await proof.check(
          details,
          '任务页展示 B 的第 31 号议题正文，未再请求系统浏览器。',
          body,
          async () => {
            await open('项目 B 议题', issue)
            await task.click()
            await expect(body).toBeVisible()
            const number = await verifyRequests('issue', issue)
            return `B 第 ${number} 号议题，正文为「${await body.innerText()}」。`
          },
          ['M171/open/issue']
        )
        const reviewText = page.getByText(reviewBody, { exact: true })
        await proof.check(
          review,
          '仍是项目 B 的第 31 号，展示合并请求的正文，不沿用刚读过的议题。',
          reviewText,
          async () => {
            await body.click()
            await page.keyboard.press('Escape')
            await expect(body).toBeHidden()
            await page.keyboard.press('Escape')
            await expect(link('项目 B 评审')).toBeVisible()
            const before = (await probe.jsonValue()).details.length
            await open('项目 B 评审', reviewUrl)
            await task.click()
            await expect(reviewText).toBeVisible()
            await expect(body).toBeHidden()
            const number = await verifyRequests('mr', reviewUrl, before)
            return `B 第 ${number} 号合并请求，正文为「${await reviewText.innerText()}」。`
          },
          ['M171/open/mr']
        )
      } finally {
        await proof.close()
      }
    } finally {
      await probe.dispose()
      await finishTaskSources(service, info)
    }
  }
)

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

const action = '切到第二个聊天后放行第一条聊天的任务请求'
const hold = '先正常打开第 31 号议题，再暂缓第 32 号议题'
test(
  'M171-02 · 切换原生聊天后，迟到的议题详情不抢回焦点',
  notes(
    'M171',
    { 'open/leave': [hold, action] },
    '同一聊天打开两条不同链接，第二条查询期间切换标签。',
    '本机两份聊天记录，隔离 CodeHub 提供同仓第 31、32 号议题。',
    '主进程记录请求并延迟成功响应，核对活动标签和正文，未访问真实服务。',
    true
  ),
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    const { repoIds } = await projectLinks(page, projects)
    const source = await taskSources(electronApp, repoIds)
    const prefix = `${base}project-B/issues/`
    const probe = await electronApp.evaluateHandle(
      ({ ipcMain }, { repo, prefix }) => {
        const state = { waiting: false, returned: false, invalid: 0, release: () => {} }
        for (const name of ['codehub:viewTask', 'codehub:listComments', 'shell:openUrl']) {
          ipcMain.removeHandler(name)
        }
        ipcMain.handle('codehub:listComments', () => [])
        ipcMain.handle('shell:openUrl', () => {
          state.invalid++
        })
        ipcMain.handle(
          'codehub:viewTask',
          async (_event, args: Parameters<CodeHubApi['viewTask']>[0]) => {
            const { iid, kind, repoId, expectedUrl } = args
            const url = prefix + iid
            if (
              repoId !== repo ||
              kind !== 'issue' ||
              ![31, 32].includes(iid) ||
              (expectedUrl !== undefined && expectedUrl !== url)
            ) {
              state.invalid++
              throw new Error('请求不符')
            }
            if (iid === 32 && expectedUrl === url) {
              state.waiting = true
              await new Promise<void>((resolve) => {
                state.release = resolve
              })
              state.returned = true
            }
            return {
              iid,
              title: `议题${iid}`,
              description: `独立正文${iid}`,
              state: 'opened',
              url,
              author: null,
              assignees: [],
              reviewers: [],
              labels: [],
              sourceBranch: null,
              targetBranch: null
            }
          }
        )
        return state
      },
      { repo: repoIds.B, prefix }
    )
    const proof = await evidence(page, info)
    try {
      await ensureTerminalVisible(page)
      await enableNativeChatSetting(page)
      await page.evaluate(() =>
        window
          .__store!.getState()
          .updateSettingsOrThrow({ openLinksInApp: false, terminalLinkClickBehavior: 'actions' })
      )
      async function chat(assistantText: string) {
        const { paneKey, worktreeId } = await waitForActivePaneHookDescriptor(page)
        const [tabId] = paneKey.split(':')
        const sessionId = randomUUID()
        const transcriptPath = path.join(projects.A, `${sessionId}.jsonl`)
        await writeFile(
          transcriptPath,
          claudeTranscriptLines({ sessionId, userText: '列出相关内容', assistantText }),
          { flag: 'wx' }
        )
        await seedClaudeProviderSession(page, { paneKey, worktreeId, sessionId, transcriptPath })
        await toggleTerminalTabToChatView(page, { tabId, worktreeId })
        const pane = page.locator(
          `[data-terminal-overlay-tab-id="${tabId}"] [data-native-chat-window]`
        )
        await expect(pane).toBeVisible({ timeout: 30000 })
        return {
          tabId,
          worktreeId,
          pane,
          button: page.locator(`[data-testid="sortable-tab"][data-tab-id="${tabId}"]`)
        }
      }
      const second = await chat('第二个会话保留这段文字')
      const marker = second.pane.getByText('第二个会话保留这段文字', { exact: true })
      await expect(marker).toBeVisible()
      const id = await page.evaluate((tree) => {
        const s = window.__store!.getState()
        const tab = s.createTab(tree, undefined, undefined, { activate: true })
        s.setActiveTab(tab.id)
        return tab.id
      }, second.worktreeId)
      await expect
        .poll(async () => (await waitForActivePaneHookDescriptor(page)).paneKey.split(':')[0])
        .toBe(id)
      const first = await chat(`[对照任务](${prefix}31) · [在途任务](${prefix}32)`)
      expect(first.tabId).toBe(id)
      async function open(name: string) {
        await first.pane.locator('a').filter({ hasText: name }).click()
        await page
          .locator('[data-link-action-popover] button span[title]')
          .filter({ hasText: /^(在任务中打开|Open in Task)$/i })
          .click()
      }
      const active = () =>
        page.evaluate(() => {
          const s = window.__store!.getState()
          return { tab: s.activeTabId, view: s.activeView, tree: s.activeWorktreeId }
        })
      const original = await active()
      await proof.check(
        hold,
        '对照任务正文可见，第二条请求到达时仍停在原聊天。',
        first.pane,
        async () => {
          await open('对照任务')
          const body = page.getByText('独立正文31', { exact: true })
          await expect(body).toBeVisible()
          await body.click()
          await page.keyboard.press('Escape')
          await expect(body).toBeHidden()
          await page.keyboard.press('Escape')
          await open('在途任务')
          await expect.poll(() => probe.evaluate((s) => s.waiting)).toBe(true)
          expect(await probe.evaluate((s) => s.returned)).toBe(false)
          expect(await active()).toEqual(original)
          return '第 31 号正文可见并已关闭，第 32 号任务正在等待。'
        },
        ['M171/open/leave']
      )
      await proof.check(
        action,
        '第二个聊天仍处于活动状态，没有打开旧详情。',
        marker,
        async () => {
          await second.button.click()
          await expect(marker).toBeVisible()
          const target = { ...original, tab: second.tabId }
          expect(await active()).toEqual(target)
          await probe.evaluate((s) => s.release())
          await expect.poll(() => probe.evaluate((s) => s.returned)).toBe(true)
          // Round trip to the same main process after returning the pending IPC response.
          await page.evaluate(async () => {
            await window.api.repos.list()
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            )
          })
          expect(await active()).toEqual(target)
          await expect(marker).toBeVisible()
          await expect(page.getByText('独立正文32', { exact: true })).toBeHidden()
          await expect(
            page.locator('[data-contextual-tour-target="tasks-search-presets"]')
          ).toBeHidden()
          expect(await probe.evaluate((s) => s.invalid)).toBe(0)
          return `第 32 号响应已返回，当前为${await marker.innerText()}`
        },
        ['M171/open/leave']
      )
    } finally {
      await probe.evaluate((s) => s.release())
      await probe.dispose()
      await proof.close()
      await finishTaskSources(source, info)
    }
  }
)

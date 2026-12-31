import type { Locator } from '@playwright/test'
import {
  emitCodexHookStatus,
  readHookEndpoint
} from '../../../e2e/app-fixtures/agent-hook-endpoint'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../../e2e/terminal/input/terminal-active-pane'
import { evidence, observePage } from '../../support/evidence'
import { projectLinks, projectTest as test } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'
import { notes } from '../../support/version-projects'

const order = '打开活动中心，对照先后收到的两条请求'
const search = '搜索接口手册，再清除搜索'
const board = '回到版本工作区，在实验性设置开启智能体仪表盘，从侧栏打开'
const popout = '在仪表盘设置中切换到弹出窗口'
const back = '关闭弹窗，在实验性设置改回窗口内，再次打开看板'
const off = '从实验性设置停用仪表盘并返回工作区'
const a = '请确认接口手册的目录'
const b = '请确认测试计划的日期'
const working = '正在排版发布记录'
const done = '完成附录整理'

async function inspectBoard(container: Locator) {
  const summary = []
  for (const [name, prompts] of [
    [/^(需要你|Needs You)$/i, [a, b]],
    [/^(工作中|Working)$/i, [working]],
    [/^(已完成|Done)$/i, [done]]
  ] as const) {
    const lane = container.getByRole('region', { name })
    await expect(lane).toBeVisible()
    await expect(lane.locator('header span').last()).toHaveText(String(prompts.length))
    for (const prompt of prompts) {
      await expect(lane.getByRole('button').filter({ hasText: prompt })).toHaveCount(1)
      await expect(lane.getByRole('button').filter({ hasText: prompt })).toBeVisible()
    }
    summary.push(`${await lane.getAttribute('aria-label')}有「${prompts.join('」、「')}」`)
  }
  return summary.join('，')
}

test(
  'M150-02 · 在收件箱筛选跨工作区请求，切到仪表盘和弹窗核对三类会话，再关闭看板',
  notes(
    'M150',
    { 'entry/sidebar': board, 'entry/popout': popout, 'entry/off': [back, off] },
    '先筛选两棵主树的请求，再核对两种看板中每张卡片的状态和归属。',
    '本机两个临时项目，四个真实终端。回环钩子提供工作和完成事件，夹具将两条请求设为等待。',
    '核对排序、搜索、窗口切换与停用结果。没有连接真实模型，也未发送请求到外部服务。',
    true,
    { M151: { 'rail/requests': [order, search] } }
  ),
  async ({ workbenchPage: page, electronApp, projects }, info) => {
    await handleStatusNotice(page)
    const { repoIds } = await projectLinks(page, projects)
    const endpoint = await readHookEndpoint(electronApp)
    const create = async (repoId: string, extra: boolean) => {
      const id = await page.evaluate(
        ({ repoId, extra }) => {
          const s = window.__store!.getState()
          const tree = s.worktreesByRepo[repoId].find((w) => w.isMainWorktree)!
          s.setActiveWorktree(tree.id, 'local')
          if (extra) {
            const tab = s.createTab(tree.id)
            s.setActiveTab(tab.id)
          }
          return tree.id
        },
        { repoId, extra }
      )
      await ensureTerminalVisible(page)
      const pane = await waitForActivePaneHookDescriptor(page)
      expect(pane.worktreeId).toBe(id)
      return pane
    }
    const first = await create(repoIds.A, false)
    const last = await create(repoIds.B, false)
    const finished = await create(repoIds.B, true)
    const running = await create(repoIds.A, true)
    expect(new Set([first, last, finished, running].map((pane) => pane.paneKey)).size).toBe(4)
    expect(first.worktreeId).not.toBe(last.worktreeId)
    async function publish(pane: typeof first, prompt: string, ask = false) {
      await emitCodexHookStatus(endpoint, { ...pane, state: 'working', prompt })
      await expect
        .poll(() =>
          page.evaluate((key) => {
            const status = window.__store!.getState().agentStatusByPaneKey.get(key)
            return [status?.state, status?.prompt]
          }, pane.paneKey)
        )
        .toEqual(['working', prompt])
      if (ask) {
        return page.evaluate(
          ({ paneKey, worktreeId, prompt }) => {
            const store = window.__store!
            store
              .getState()
              .setAgentStatus(
                paneKey,
                { agentType: 'codex', state: 'waiting', prompt },
                'Codex',
                undefined,
                { worktreeId }
              )
            const status = store.getState().agentStatusByPaneKey.get(paneKey)
            if (status?.state !== 'waiting') {
              throw new Error('测试请求未进入等待状态')
            }
            return status.stateStartedAt
          },
          { ...pane, prompt }
        )
      }
      return 0
    }
    const earlier = await publish(first, a, true)
    const later = await publish(last, b, true)
    expect(later).toBeGreaterThan(earlier)
    const proof = await evidence(page, info)
    const inbox = page.getByRole('list', { name: /^(活动|Activity)$/i })
    const requests = inbox.locator('[data-activity-inbox-row-button]')
    const entry = page.locator('[data-contextual-tour-target="agents-sidebar"]')
    const sheet = page.locator('[data-agent-dashboard-sheet]:visible')
    const settings = page.locator('[data-settings-sidebar]')
    const toggle = page.getByRole('switch', { name: /智能体仪表盘|Agent Dashboard/i })
    const mode = (name: RegExp) =>
      page
        .getByRole('radiogroup', {
          name: /智能体仪表盘打开模式|Agent Dashboard open mode/i
        })
        .getByRole('radio', { name })
    const options = async () => {
      await page.getByRole('button', { name: /^(设置|Settings)$/i }).click()
      await settings.getByRole('button', { name: /^(实验性|Experimental)$/i }).click()
      await toggle.scrollIntoViewIfNeeded()
    }
    const closeSettings = async () => {
      await settings.getByRole('button', { name: /^(返回应用|Back to app)$/i }).click()
      await expect(settings).toBeHidden()
    }
    const both = async () => {
      await expect(requests).toHaveCount(2)
      await expect(requests).toContainText([b, a])
      return (await requests.allInnerTexts()).join('、')
    }
    const keys = ['M151/rail/requests']
    try {
      await proof.check(
        order,
        '较新的测试计划排在接口手册前，两条请求都可见。',
        inbox,
        async () => {
          await page.locator('[data-app-rail-item="activity"]').click()
          return both()
        },
        keys
      )
      await proof.check(
        search,
        '仅有接口手册，清除后两条按原顺序恢复。',
        inbox,
        async () => {
          const name = /^(搜索活动|Search activity)$/i
          await page.getByRole('button', { name }).click()
          const input = page.getByRole('textbox', { name })
          await input.fill('接口手册')
          await expect(requests).toHaveCount(1)
          await expect(requests).toContainText(a)
          const filtered = await requests.innerText()
          await input.press('Escape')
          return `搜索时「${filtered}」，清除后「${await both()}」。`
        },
        keys
      )
      await page.getByRole('button', { name: '版本工作区', exact: true }).click()
      await expect(inbox).toBeHidden()
      await publish(running, working)
      await publish(finished, done)
      await emitCodexHookStatus(endpoint, {
        ...finished,
        state: 'done',
        lastAssistantMessage: done
      })
      await expect
        .poll(() =>
          page.evaluate(
            (key) => window.__store!.getState().agentStatusByPaneKey.get(key)?.state,
            finished.paneKey
          )
        )
        .toBe('done')
      await proof.check(
        board,
        '出现侧栏入口，窗口内看板按需要你、工作中、已完成显示 2、1、1 张对应卡片。',
        sheet,
        async () => {
          await expect(entry).toHaveCount(0)
          await options()
          await expect(toggle).not.toBeChecked()
          await toggle.click()
          await expect(toggle).toBeChecked()
          await closeSettings()
          await entry.click()
          return inspectBoard(sheet)
        },
        ['M150/entry/sidebar']
      )
      await sheet
        .getByRole('button', { name: /智能体仪表盘设置|Agent Dashboard settings/i })
        .click()
      await mode(/^(弹出窗口|Pop-out)$/i).click()
      const popup = () =>
        electronApp.windows().find((win) => win !== page && win.url().includes('/popout.html'))
      await expect.poll(() => Boolean(popup())).toBe(true)
      const windowPage = popup()!
      const second = await evidence(windowPage, info)
      try {
        await second.check(
          popout,
          '主窗口看板关闭，独立看板显示相同的三组会话。',
          windowPage.locator('body'),
          async () => {
            await expect(sheet).toBeHidden()
            return inspectBoard(windowPage.locator('body'))
          },
          ['M150/entry/popout']
        )
      } finally {
        await second.close()
        observePage(info, page)
      }
      const disable = ['M150/entry/off']
      await proof.check(
        back,
        '独立看板关闭，窗口内再次看到三组会话。',
        sheet,
        async () => {
          await windowPage.close()
          await options()
          const inside = mode(/^(窗口内|In-window)$/i)
          await inside.click()
          await expect(inside).toBeChecked()
          await closeSettings()
          await entry.click()
          return inspectBoard(sheet)
        },
        disable
      )
      await proof.check(
        off,
        '工作区列表可见，看板入口和窗口内面板消失，设置已关闭。',
        page.locator('[data-worktree-sidebar]'),
        async () => {
          await options()
          await toggle.click()
          await expect(toggle).not.toBeChecked()
          await closeSettings()
          await expect(page.locator('[data-worktree-sidebar]')).toBeInViewport()
          await expect(entry).toHaveCount(0)
          await expect(sheet).toHaveCount(0)
          expect(
            (await page.evaluate(() => window.api.settings.get())).experimentalAgentDashboardPopout
          ).toBe(false)
          expect(
            await page.evaluate(() => window.__store!.getState().agentDashboardDrawerOpen)
          ).toBe(false)
          return '工作区列表可见，仪表盘开关和窗口内展开状态均已关闭。'
        },
        disable
      )
    } finally {
      await proof.close()
    }
  }
)

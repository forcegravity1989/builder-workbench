import type { Locator } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { waitForActivePanePtyId } from '../../../e2e/terminal/input/terminal'
import { splitMarkerEchoCommand } from '../../../e2e/terminal/input/terminal-marker-echo-command'
import {
  getTerminalContentForPtyId,
  waitForPtyShellEcho
} from '../../../e2e/terminal/lifecycle/terminal-pty-readiness'
import { prepareCard } from '../../support/card'
import { evidence, test } from '../../support/evidence'
import { handleStatusNotice } from '../../support/status-notice'
import { notes } from '../../support/version-projects'

const split = '收起资源管理器，从终端页头向右拆分，再展开资源管理器'
const switchBack = '切到 B 输入，切回 A 不点终端直接输入'

test(
  'M153-01 · 收放资源管理器并拆分终端，切回工作树后键盘输入仍在右侧分栏',
  notes(
    'M153',
    { 'layout/normal': split, 'layout/switch': switchBack },
    '在主工作树 A 左右分栏分别输入，切到普通工作树 B 输入，再切回 A。',
    '临时项目两棵工作树各有独立的本机终端。命令输出会把两段标记拼成一个词。',
    '核对普通工作区的页头留位、拆分、内容和焦点。未测版本、指标、远程和升级。'
  ),
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    test.setTimeout(150000)
    await handleStatusNotice(page)
    const { main, card } = await prepareCard(page, seededRepoPath)
    async function select(row: Locator) {
      await row.click()
      await expect(row).toHaveAttribute('aria-current', 'page')
      await expect
        .poll(() => page.evaluate(() => window.__store!.getState().activeWorktreeId))
        .toBe(await row.getAttribute('data-worktree-id'))
    }
    async function prepare(row: Locator) {
      await select(row)
      await ensureTerminalVisible(page)
      const id = await waitForActivePanePtyId(page)
      await waitForPtyShellEcho(page, id, 30000)
      return id
    }
    const other = await prepare(card)
    const left = await prepare(main)
    expect(other).not.toBe(left)
    const overlay = page.locator('[data-terminal-overlay-tab-id]:visible')
    const panes = overlay.locator('.pane[data-pty-id]:visible')
    const toggle = page.getByRole('button', { name: /^(切换右侧边栏|Toggle right sidebar)$/i })
    const strip = page.locator(
      '[data-tab-group-strip-id]:visible [data-terminal-focus-release-surface] > :first-child'
    )
    const isOpen = () => page.evaluate(() => window.__store!.getState().rightSidebarOpen)
    const content = (id: string) => getTerminalContentForPtyId(page, id, 16000)
    async function type(id: string, mark: string) {
      await expect.poll(() => waitForActivePanePtyId(page)).toBe(id)
      // Leave focus exactly where the preceding click put it. PTY writes bypass this check.
      await expect(panes.locator('.xterm-helper-textarea:focus')).toHaveCount(1)
      await page.keyboard.type(splitMarkerEchoCommand('MON153', mark))
      await page.keyboard.press('Enter')
      await expect.poll(() => content(id)).toContain(`MON153${mark}`)
    }
    const proof = await evidence(page, info)
    let right = ''
    async function layout() {
      await expect(panes).toHaveCount(2)
      await expect(panes.nth(0)).toHaveAttribute('data-pty-id', left)
      await expect(panes.nth(1)).toHaveAttribute('data-pty-id', right)
      const [a, b] = await panes.evaluateAll((nodes) =>
        nodes.map((el) => {
          const { left, right, top } = el.getBoundingClientRect()
          return { left, right, top }
        })
      )
      expect(a.right).toBeLessThanOrEqual(b.left + 1)
      expect(Math.abs(a.top - b.top)).toBeLessThan(2)
    }
    try {
      await proof.check(
        split,
        '页签没有遮住右栏开关，拆分后展开右栏，两侧保留各自的终端和内容。',
        overlay,
        async () => {
          if (!(await isOpen())) {
            await toggle.click()
            await expect.poll(isOpen).toBe(true)
          }
          await toggle.click()
          await expect.poll(isOpen).toBe(false)
          await expect(toggle).toBeVisible()
          await expect
            .poll(async () => {
              const [row, button] = await Promise.all([strip.boundingBox(), toggle.boundingBox()])
              return !!row && !!button && row.x + row.width <= button.x + 1
            })
            .toBe(true)
          await panes.locator('.xterm-screen').click()
          await type(left, 'LEFT')
          const header = overlay.locator('[data-pane-title-leaf-id][data-active-pane]')
          const button = header.getByRole('button', {
            name: /^(向右拆分终端|Split Terminal Right)$/i
          })
          await button.hover()
          await button.click()
          await expect(panes).toHaveCount(2)
          await expect.poll(() => waitForActivePanePtyId(page)).not.toBe(left)
          right = await waitForActivePanePtyId(page)
          expect(right).not.toBe(other)
          await waitForPtyShellEcho(page, right, 30000)
          await type(right, 'RIGHT')
          await layout()
          await toggle.click()
          await expect.poll(isOpen).toBe(true)
          await layout()
          expect(await content(left)).toContain('MON153LEFT')
          expect(await content(right)).toContain('MON153RIGHT')
          return '页签止于开关左侧，展开后左侧保留 LEFT，右侧保留 RIGHT。'
        },
        ['M153/layout/normal']
      )
      await proof.check(
        switchBack,
        'B 只收到自己的输入。回 A 左右分栏未互换，追加输入落在原活动右栏。',
        overlay,
        async () => {
          await select(card)
          await type(other, 'OTHER')
          expect(await content(other)).not.toMatch(/MON153(LEFT|RIGHT)/)
          await select(main)
          await layout()
          await type(right, 'BACK')
          const l = await content(left)
          const r = await content(right)
          expect(l).toContain('MON153LEFT')
          expect(l).not.toMatch(/MON153(RIGHT|OTHER|BACK)/)
          expect(r).toContain('MON153RIGHT')
          expect(r).not.toMatch(/MON153(LEFT|OTHER)/)
          return 'B 收到 OTHER，回到 A 左侧只有 LEFT，右侧保留 RIGHT 并收到 BACK。'
        },
        ['M153/layout/switch']
      )
    } finally {
      await proof.close()
    }
  }
)

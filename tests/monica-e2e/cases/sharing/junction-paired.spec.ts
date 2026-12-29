import { readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import type { Page } from '@playwright/test'
import type { RuntimeTerminalPathResolution } from '../../../../src/shared/terminal/runtime-terminal-file-path'
import { callPairedRuntime } from '../../../e2e/app-fixtures/paired-client-host-session'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import {
  focusActiveTerminalInput,
  waitForActivePanePtyId
} from '../../../e2e/terminal/input/terminal'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const file = 'report.txt'
const alias = '../manual-link/report.txt'
const open = '在配对终端点击联接路径，在新标签页打开'
const back = '切回终端停留超过十分钟，改写主机工作树文件后切回同一标签'

async function clickOutput(page: Page) {
  await waitForActivePanePtyId(page, 30000)
  await focusActiveTerminalInput(page)
  await page.keyboard.insertText(`echo ${alias}`)
  await page.keyboard.press('Enter')
  const position = () =>
    page.evaluate((text) => {
      const tab = window.__store!.getState().activeTabId
      const pane = tab && window.__paneManagers?.get(tab)?.getActivePane?.()
      if (!pane) {
        return null
      }
      const { buffer, rows, cols } = pane.terminal
      const rect = pane.container.querySelector('.xterm-screen')?.getBoundingClientRect()
      if (!rect?.width) {
        return null
      }
      for (let i = rows - 1; i >= 0; i--) {
        const line = buffer.active.getLine(buffer.active.viewportY + i)?.translateToString(true)
        if (line === text) {
          return {
            tab,
            x: rect.left + (rect.width * (text.length - 5.5)) / cols,
            y: rect.top + (rect.height * (i + 0.5)) / rows
          }
        }
      }
      return null
    }, alias)
  await expect.poll(position, { timeout: 30000 }).toBeTruthy()
  const hit = (await position())!
  await page.mouse.move(hit.x, hit.y)
  const tooltip = page.locator(
    `[data-terminal-overlay-tab-id=${JSON.stringify(hit.tab)}] .pane-link-tooltip`
  )
  await expect(tooltip).toContainText(file)
  await page.mouse.click(hit.x, hit.y)
  const menu = page.locator('[data-link-action-popover]')
  await expect(menu.locator('[data-terminal-link-destination]')).toContainText(file)
  await menu.getByRole('button', { name: /^(Open in new tab|在新标签页中打开)$/i }).click()
  return hit.tab
}

test.use({ trace: 'off' })
test(
  'M204-01 · 经目录联接打开配对工作树文件，十分钟后切回原标签读到主机新内容',
  {
    annotation: [
      ...pointNotes('M204', { 'junction/current': [open, back] }),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description: '从工作树外的 Windows 目录联接打开树内文件，保持原标签并切换到终端。'
      },
      {
        type: '前提',
        description: 'Windows 回环全权限配对，保持唤醒，按编号单独运行并预留约十五分钟。'
      },
      {
        type: '范围',
        description:
          '本机双进程共享磁盘。测试进程改写主机工作树文件，独立对照配对主机读回与原标签内容。未追踪编辑器内部请求，未验其他工作树、外部文件、只读权限和物理双机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    info.setTimeout(16 * 60000)
    const page = pair.guest.page
    const path = join(projects.A, file)
    const link = join(dirname(projects.A), 'manual-link')
    symlinkSync(projects.A, link, 'junction')
    writeFileSync(path, 'BEFORE-JUNCTION', { flag: 'wx' })
    expect(realpathSync.native(join(link, file))).toBe(realpathSync.native(path))
    const repo = await pair.host.page.evaluate(async (path) => {
      const r = await window.api.repos.add({ path })
      if ('error' in r) {
        throw new Error('主机接入项目失败')
      }
      return r.repo.displayName
    }, projects.A)
    const hostTree = await selectMain(pair.host.page, repo, null)
    await ensureTerminalVisible(pair.host.page)
    const pairing = await fullDesktopPair(pair, '联接文件主机')
    try {
      const environment = await pairing.connect(false)
      const tree = await selectMain(page, repo, environment)
      expect(tree).toBe(hostTree)
      await ensureTerminalVisible(page, 30000)
      await page.evaluate(() =>
        window.__store!.getState().updateSettingsOrThrow({
          terminalLinkClickBehavior: 'actions',
          terminalLinkActionPopoverEnabled: true
        })
      )
      // Require the absolute grant branch before testing its conversion to a workspace address.
      const probe = await callPairedRuntime<RuntimeTerminalPathResolution>(
        page,
        environment,
        'files.resolveTerminalPath',
        { worktree: `id:${tree}`, pathText: join(link, file), crossWorkspace: true }
      )
      expect(probe.worktree).toBe(tree)
      expect(probe.relativePath).toBeNull()
      if (
        probe.openTarget?.kind !== 'absolute-file' ||
        probe.openTarget.readOnly ||
        !probe.openTarget.grantId
      ) {
        throw new Error('需要配对主机确认联接产生完全访问的临时文件授权')
      }
      expect(probe.openTarget.absolutePath).toBe(probe.absolutePath)
      expect(normalize(probe.absolutePath!)).toBe(normalize(realpathSync.native(path)))
      const lines = page.locator('.monaco-editor:visible .view-lines')
      const read = async (marker: string) => {
        await expect(lines).toHaveText(marker, { timeout: 30000 })
        const disk = readFileSync(path, 'utf8')
        expect(disk).toBe(marker)
        const remote = await callPairedRuntime<{ content: string }>(
          page,
          environment,
          'files.read',
          {
            worktree: `id:${hostTree}`,
            relativePath: file
          }
        )
        expect(remote.content).toBe(disk)
        const current = await page.evaluate(
          ({ tree, file }) => {
            const state = window.__store!.getState()
            const docs = state.openFiles.filter(
              (f) => f.worktreeId === tree && f.relativePath === file
            )
            const tabs = (state.unifiedTabsByWorktree[tree] ?? []).filter(
              (t) => t.contentType === 'editor' && docs.some((f) => f.id === t.entityId)
            )
            return {
              tree: state.activeWorktreeId,
              files: docs.map((f) => ({
                id: f.id,
                path: f.filePath,
                owner: f.runtimeEnvironmentId,
                grant: !!f.terminalArtifactGrantId
              })),
              tabs: tabs.map((t) => t.id)
            }
          },
          { tree, file }
        )
        expect(current.tree).toBe(tree)
        expect(current.files).toHaveLength(1)
        expect(current.files[0].owner).toBe(environment)
        expect(current.files[0].grant).toBe(false)
        expect(normalize(current.files[0].path)).toBe(normalize(realpathSync.native(path)))
        expect(current.tabs).toHaveLength(1)
        return current
      }
      let terminal = ''
      let original!: Awaited<ReturnType<typeof read>>
      const proof = await evidence(page, info)
      try {
        await proof.check(
          open,
          '原工作树的文件标签显示主机初始内容。',
          lines,
          async () => {
            terminal = await clickOutput(page)
            original = await read('BEFORE-JUNCTION')
            return '终端通过联接打开 report.txt，原标签、配对主机读回和磁盘内容均为 BEFORE-JUNCTION。'
          },
          ['M204/junction/current']
        )
        await proof.check(
          back,
          '不用重开文件，原标签显示 AFTER-JUNCTION，没有授权过期提示。',
          lines,
          async () => {
            await page.locator(`[data-tab-id=${JSON.stringify(terminal)}]:visible`).click()
            const screen = page.locator(
              `[data-terminal-overlay-tab-id=${JSON.stringify(terminal)}] .xterm-screen:visible`
            )
            await expect(screen).toBeVisible()
            const tab = page.locator(
              `div[data-tab-id=${JSON.stringify(original.tabs[0])}][data-active]:visible`
            )
            await expect(tab).toContainText(file)
            await expect(tab).toHaveAttribute('data-active', 'false')
            const start = Date.now()
            await new Promise((resolve) => setTimeout(resolve, 605000))
            const seconds = Math.floor((Date.now() - start) / 1000)
            expect(seconds).toBeGreaterThan(600)
            await expect(screen).toBeVisible()
            writeFileSync(path, 'AFTER-JUNCTION')
            await tab.click()
            await expect(tab).toHaveAttribute('data-active', 'true')
            expect(await read('AFTER-JUNCTION')).toEqual(original)
            await expect(
              page.getByText(/授权.*过期|grant.*expired|access.*expired/i).filter({ visible: true })
            ).toHaveCount(0)
            return `等待 ${seconds} 秒，切回原标签，显示内容、配对主机读回和磁盘内容均为 AFTER-JUNCTION，文件与标签编号未变，没有临时授权或到期提示。`
          },
          ['M204/junction/current']
        )
      } finally {
        await proof.close()
      }
    } finally {
      await pairing.revoke()
    }
  }
)

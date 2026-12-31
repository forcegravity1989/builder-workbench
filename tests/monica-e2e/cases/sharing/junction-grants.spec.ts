import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { callStartupExecRuntime } from '../../../e2e/app-fixtures/startup-exec-readiness-oracle'
import { closeStreamingTerminals } from '../../../e2e/app-fixtures/streaming-terminal-cleanup'
import {
  callEnvironment,
  createPairedHostTerminal,
  openPairedClientTab
} from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const other = '从原终端打开另一工作树的联接，核对单文件授权'
const outside = '从原终端打开未登记目录的联接，核对单文件授权'

test.use({ trace: 'off' })
test(
  'M204-03 · 配对终端打开另一工作树和树外文件，单文件授权不能交叉使用',
  {
    annotation: [
      ...pointNotes('M204', { 'junction/other': other, 'junction/outside': outside }),
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          'Windows 临时主机登记两份 Git 项目，访客通过回环完全访问。两处目录联接分别指向第二个项目和未登记的目录。'
      },
      {
        type: '场景',
        description:
          '从第一个项目的配对终端分别点开两个联接，用每个文件的授权尝试读取另一份文件，再读取原文件。'
      },
      {
        type: '范围',
        description:
          '完全访问时主机自动签发单文件授权，检查授权绑定的原路径与交叉读取拒绝。未验授权过期、手动审批或跨机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const root = dirname(projects.A)
    const external = [
      { action: other, dir: 'other', marker: 'OTHER-WORKTREE', id: 'M204/junction/other' },
      { action: outside, dir: 'outside', marker: 'OUTSIDE-REVIEW', id: 'M204/junction/outside' }
    ]
    const paths = external.map((item) => {
      const dir = item.action === other ? projects.B : join(root, 'outside-data')
      if (item.action === outside) {
        mkdirSync(dir)
      }
      const fileName = `${item.dir}.txt`
      const path = join(dir, fileName)
      const folder = `${item.dir}-link`
      symlinkSync(dir, join(root, folder), 'junction')
      writeFileSync(path, item.marker, { flag: 'wx' })
      const canonical = realpathSync.native(path)
      expect(realpathSync.native(join(root, folder, fileName))).toBe(canonical)
      return { ...item, canonical, fileName, alias: `../${folder}/${fileName}` }
    })

    const owner = pair.host.page
    const page = pair.guest.page
    const register = (path: string) =>
      owner.evaluate(async (dir) => {
        const result = await window.api.repos.add({ path: dir })
        if ('error' in result) {
          throw new Error('无法登记测试项目')
        }
        return result.repo.displayName
      }, path)
    const first = await register(projects.A)
    const second = await register(projects.B)
    const secondTree = await selectMain(owner, second, null)
    const tree = await selectMain(owner, first, null)
    expect(secondTree).not.toBe(tree)
    const pairing = await fullDesktopPair(pair, '联接文件主机')
    const failures: unknown[] = []
    const terminals: string[] = []
    try {
      const environmentId = await pairing.connect(false)
      expect(await selectMain(page, first, environmentId)).toBe(tree)
      await page.evaluate(() =>
        window.__store!.getState().updateSettingsOrThrow({
          terminalLinkClickBehavior: 'actions',
          terminalLinkActionPopoverEnabled: true
        })
      )

      const openAlias = async (alias: string, name: string) => {
        const terminal = await createPairedHostTerminal(page, environmentId, tree, `echo ${alias}`)
        terminals.push(terminal.terminal)
        await openPairedClientTab(page, tree, terminal.webTabId)
        // Resolve the cell on the mirrored tab itself, not another terminal with similar output.
        const position = () =>
          page.evaluate(
            ({ tab, alias }) => {
              const pane = window.__paneManagers?.get(tab)?.getActivePane()
              const rect = pane?.container.querySelector('.xterm-screen')?.getBoundingClientRect()
              if (!pane || !rect?.width) {
                return null
              }
              const { buffer, rows, cols } = pane.terminal
              for (let i = rows - 1; i >= 0; i--) {
                const text = buffer.active
                  .getLine(buffer.active.viewportY + i)
                  ?.translateToString(true)
                if (text === alias) {
                  return {
                    x: rect.left + (rect.width * (alias.length - 5.5)) / cols,
                    y: rect.top + (rect.height * (i + 0.5)) / rows
                  }
                }
              }
              return null
            },
            { tab: terminal.webTabId, alias }
          )
        await expect.poll(position, { timeout: 30000 }).toBeTruthy()
        const hit = (await position())!
        await page.mouse.move(hit.x, hit.y)
        await expect(page.locator('.pane-link-tooltip:visible')).toContainText(name)
        await page.mouse.click(hit.x, hit.y)
        const menu = page.locator('[data-link-action-popover]')
        await expect(menu.locator('[data-terminal-link-destination]')).toContainText(name)
        await menu.getByRole('button', { name: /^(Open in new tab|在新标签页中打开)$/i }).click()
      }
      const lines = page.locator('.monaco-editor:visible .view-lines')

      const proof = await evidence(page, info)
      try {
        for (const [index, item] of paths.entries()) {
          await proof.check(
            item.action,
            '当前树相对读取和交叉使用授权均被拒。必须持有主机单独签发的文件授权才能读取正文。',
            lines,
            async () => {
              await expect(
                callEnvironment(page, environmentId, 'files.read', {
                  worktree: `id:${tree}`,
                  relativePath: item.alias
                })
              ).rejects.toThrow(/invalid_relative_path/)
              await openAlias(item.alias, item.fileName)
              await expect
                .poll(
                  () =>
                    page.evaluate((path) => {
                      const state = window.__store!.getState()
                      const target = state.openFiles.find((f) => f.filePath === path)
                      if (target && !target.terminalArtifactGrantId) {
                        return 'missing'
                      }
                      return target ? 'granted' : 'pending'
                    }, item.canonical),
                  { timeout: 30000 }
                )
                .toBe('granted')
              await expect(lines).toHaveText(item.marker, { timeout: 30000 })
              const current = await page.evaluate(
                ({ tree, environmentId, canonical }) => {
                  const s = window.__store!.getState()
                  const file = s.openFiles.find(
                    (f) =>
                      f.worktreeId === tree &&
                      f.runtimeEnvironmentId === environmentId &&
                      f.filePath === canonical
                  )
                  if (!file?.terminalArtifactGrantId) {
                    throw new Error('未保留独立的单文件授权')
                  }
                  return { grantId: file.terminalArtifactGrantId, tree: s.activeWorktreeId }
                },
                { tree, environmentId, canonical: item.canonical }
              )
              expect(current.tree).toBe(tree)
              const readGrant = (absolutePath: string) =>
                callEnvironment(page, environmentId, 'files.readTerminalArtifact', {
                  worktree: `id:${tree}`,
                  grantId: current.grantId,
                  absolutePath
                })
              await expect(readGrant(paths[1 - index].canonical)).rejects.toThrow(
                /terminal_file_grant_mismatch/
              )
              expect(await readGrant(item.canonical)).toMatchObject({ content: item.marker })
              return `当前树未切换。主机拒绝把该授权用于另一份文件，原文件授权读取和编辑器均为 ${item.marker}。`
            },
            [item.id]
          )
        }
      } finally {
        await proof.close()
      }
    } catch (error) {
      failures.push(error)
    } finally {
      await closeStreamingTerminals(terminals, (method, terminal) =>
        callStartupExecRuntime(owner, method, { terminal })
      ).catch((error) => failures.push(error))
      await pairing.revoke().catch((error) => failures.push(error))
    }
    if (failures.length) {
      throw new AggregateError(failures, '联接文件验证或回收失败')
    }
  }
)

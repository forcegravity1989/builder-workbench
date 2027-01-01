import { readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { callStartupExecRuntime } from '../../../e2e/app-fixtures/startup-exec-readiness-oracle'
import { closeStreamingTerminals } from '../../../e2e/app-fixtures/streaming-terminal-cleanup'
import {
  callEnvironment,
  createPairedHostTerminal,
  openPairedClientTab
} from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import { evidence } from '../../support/evidence'
import { checkMode, withMembers } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const open = '甲获得完全访问，在配对终端点击联接路径打开原文件'
const save = '主人收回权限，甲在原标签修改并保存，主人查看拒绝记录与磁盘'
const ids = ['M204/junction/readonly']
const name = 'review.txt'
const alias = '../review-link/review.txt'
const original = 'OWNER-REVIEW'
const draft = 'GUEST-EDIT'

test.use({ trace: 'off' })
test(
  'M204-02 · 通过目录联接打开的原标签在收权后仍能阅读，保存被主机拒绝',
  {
    annotation: [
      ...pointNotes('M204', { 'junction/readonly': [open, save] }),
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description: 'Windows 临时团队项目，访客可由主人在线升降权，目录联接指回当前工作树。'
      },
      {
        type: '场景',
        description: '先按完全访问打开文件，再降为只读，从同一标签保存并核对主机记录。'
      },
      {
        type: '范围',
        description: '只验回环配对和主机拒绝的保存，不验联接指向树外、授权计时或跨机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const file = join(projects.A, name)
    const link = join(dirname(projects.A), 'review-link')
    symlinkSync(projects.A, link, 'junction')
    writeFileSync(file, original, { flag: 'wx' })
    expect(realpathSync.native(join(link, name))).toBe(realpathSync.native(file))
    await withMembers(pair, projects.A, async ({ first, list }) => {
      const page = pair.guest.page
      const owner = pair.host.page
      const row = list.getByLabel(first.name, { exact: true })
      await row.getByText(/^(完全访问|Full access)$/i).click()
      await checkMode(pair, first, 'full')
      await page.evaluate(() =>
        window.__store!.getState().updateSettingsOrThrow({
          terminalLinkClickBehavior: 'actions',
          terminalLinkActionPopoverEnabled: true
        })
      )
      const { environmentId, deviceId } = first.target
      const tree = first.tree
      const terminal = await createPairedHostTerminal(page, environmentId, tree, `echo ${alias}`)
      const lines = page.locator('.monaco-editor:visible .view-lines')
      const state = () =>
        page.evaluate(
          ({ tree, name }) => {
            const s = window.__store!.getState()
            const files = s.openFiles.filter(
              (f) => f.worktreeId === tree && f.relativePath === name
            )
            return files.map((f) => ({
              file: f.id,
              path: f.filePath,
              owner: f.runtimeEnvironmentId,
              grant: !!f.terminalArtifactGrantId,
              dirty: f.isDirty,
              tabs: (s.unifiedTabsByWorktree[tree] ?? [])
                .filter((t) => t.contentType === 'editor' && t.entityId === f.id)
                .map((t) => t.id)
            }))
          },
          { tree, name }
        )
      const proof = await evidence(page, info)
      const failures: unknown[] = []
      let before: Awaited<ReturnType<typeof state>> = []
      try {
        await proof.check(
          open,
          '打开当前树的唯一文件标签，正文与主机磁盘一致，不沿用临时树外授权。',
          lines,
          async () => {
            await openPairedClientTab(page, tree, terminal.webTabId)
            // Resolve the cell on the mirrored tab itself, not another terminal with similar output.
            const position = () =>
              page.evaluate(
                ({ tab, alias }) => {
                  const pane = window.__paneManagers?.get(tab)?.getActivePane()
                  const rect = pane?.container
                    .querySelector('.xterm-screen')
                    ?.getBoundingClientRect()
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
            await menu
              .getByRole('button', { name: /^(Open in new tab|在新标签页中打开)$/i })
              .click()
            await expect(lines).toHaveText(original, { timeout: 30000 })
            before = await state()
            expect(before).toHaveLength(1)
            expect(before[0]).toMatchObject({ owner: environmentId, grant: false, dirty: false })
            expect(normalize(before[0].path)).toBe(normalize(realpathSync.native(file)))
            expect(before[0].tabs).toHaveLength(1)
            expect(readFileSync(file, 'utf8')).toBe(original)
            return '原标签指向当前主机工作树，内容为 OWNER-REVIEW，未保存树外授权。'
          },
          ids
        )
        await proof.check(
          save,
          '授权已变为只读，原标签仍可读。保存请求到达主机且因只读被拒，主机磁盘未变。',
          lines,
          async () => {
            await row.getByText(/^(只读|Read-only)$/i).click()
            await checkMode(pair, first, 'team-read')
            const read = () =>
              callEnvironment(page, environmentId, 'files.read', {
                worktree: `id:${tree}`,
                relativePath: name
              })
            expect(await read()).toMatchObject({ content: original })
            expect(await state()).toEqual(before)
            await expect(lines).toHaveText(original)
            await lines.click()
            await page.keyboard.press('Control+a')
            await page.keyboard.insertText(draft)
            await expect(lines).toHaveText(draft)
            await expect.poll(state).toEqual([{ ...before[0], dirty: true }])
            const since = Date.now()
            await page.keyboard.press('Control+s')
            await expect
              .poll(() =>
                owner.evaluate(
                  async ({ deviceId, since, memberId }) => {
                    const { entries } = await window.api.mobile.listRuntimeAccessAudit({ since })
                    return entries
                      .filter(
                        (e) =>
                          e.at >= since &&
                          e.deviceId === deviceId &&
                          e.memberId === memberId &&
                          /^files\.(write|save)/.test(e.method)
                      )
                      .map((e) => [e.accessMode, e.result, e.errorCode])
                  },
                  { deviceId, since, memberId: first.memberId }
                )
              )
              .toEqual([['team-read', 'denied', 'forbidden']])
            expect(readFileSync(file, 'utf8')).toBe(original)
            expect(await read()).toMatchObject({ content: original })
            expect(await state()).toEqual([{ ...before[0], dirty: true }])
            await expect(lines).toHaveText(draft)
            return '主机审计确认同一成员的写入因只读被拒，磁盘和重新读取仍为 OWNER-REVIEW，原标签保留 GUEST-EDIT 草稿。'
          },
          ids
        )
      } catch (error) {
        failures.push(error)
      } finally {
        await proof.close().catch((error) => failures.push(error))
        await closeStreamingTerminals([terminal.terminal], (method, terminal) =>
          callStartupExecRuntime(owner, method, { terminal })
        ).catch((error) => failures.push(error))
      }
      if (failures.length) {
        throw new AggregateError(failures, '联接文件验证或测试终端清理失败')
      }
    })
  }
)

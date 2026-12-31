import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { updaterCodedMessage } from '../../../../src/shared/updater/updater-failure-copy'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { waitForSessionReady } from '../../../e2e/desktop/renderer-probes/store'
import { findPageByWindowKey } from '../../../e2e/golden-journeys/multi-window/multi-window-golden-assertions'
import {
  claimNewWindow,
  closeWindowByKey
} from '../../../e2e/golden-journeys/multi-window/multi-window-golden-steps'
import { evidence } from '../../support/evidence'
import { projectTest as test } from '../../support/project-links'
import { pointNotes } from '../../support/point-notes'
import { prepareUpdateCard } from '../../support/update-card'

async function draft(page: Page, root: string, repo: string, marker: string) {
  const relativePath = 'note.ts'
  const filePath = join(root, relativePath)
  writeFileSync(filePath, '// note\n', { flag: 'wx' })
  await expect
    .poll(() =>
      page.evaluate(
        (id) => window.__store!.getState().worktreesByRepo[id]?.some((w) => w.isMainWorktree),
        repo
      )
    )
    .toBe(true)
  await page.evaluate(
    ({ filePath, relativePath, repo }) => {
      const s = window.__store!.getState()
      const worktreeId = s.worktreesByRepo[repo].find((w) => w.isMainWorktree)!.id
      s.setActiveWorktree(worktreeId)
      window
        .__store!.getState()
        .openFile({ worktreeId, filePath, relativePath, language: 'typescript', mode: 'edit' })
    },
    { filePath, relativePath, repo }
  )
  const lines = page.locator('.monaco-editor:visible .view-lines')
  await expect(lines).toContainText('note')
  const append = async (text: string) => {
    await lines.locator('.view-line').first().click()
    await page.keyboard.press('End')
    await page.keyboard.type(text)
    await expect(lines).toContainText(text)
  }
  await append(marker)
  return { lines, append }
}

const blocked = '在主窗点击升级，项目副窗保存失败后查看主窗能做什么'
const unlock = '回到副窗，在原草稿末尾继续输入，再核对主窗草稿'

test.use({ trace: 'off' })
test(
  'M006-07 · 副窗保存失败时，主窗只能重试，副窗草稿还能继续编辑',
  {
    annotation: [
      ...pointNotes('M006', { 'windows/blocked': blocked, 'windows/unlock': [blocked, unlock] }),
      { type: '场景', description: '两个项目各有一份未保存的说明，升级前只有副窗保存失败。' },
      { type: '前提', description: '双项目临时桌面已显示可重启的更新，两份说明使用不同标记。' },
      { type: '环境', description: '双项目' },
      {
        type: '范围',
        description:
          '核对主窗保存、真实副窗的失败回执和输入解锁。模拟更新器转发与中止通知，安装被拦截。真正的安装决策另见 M006-01，未重启。'
      }
    ]
  },
  async ({ workbenchPage: page, projects, electronApp }, info) => {
    const { A, B } = await page.evaluate(async (dir) => {
      const A = window.__store!.getState().activeRepoId
      const r = await window.api.repos.add({ path: dir })
      if (!A || 'error' in r) {
        throw new Error('需要两个测试项目')
      }
      return { A, B: r.repo.id }
    }, projects.B)
    expect(A).not.toBe(B)
    const key = await claimNewWindow(page, { kind: 'project', hostId: 'local', repoId: B })
    try {
      const child = await findPageByWindowKey(electronApp, key)
      await waitForSessionReady(child)
      const first = await draft(page, projects.A, A, 'MainNote')
      const second = await draft(child, projects.B, B, 'OtherNote')
      const card = await prepareUpdateCard(page, electronApp)
      const idOf = async (p: Page) =>
        (await electronApp.browserWindow(p)).evaluate((win) => win.webContents.id)
      const sender = await idOf(page)
      const receiver = await idOf(child)
      const gate = await electronApp.evaluateHandle(
        ({ ipcMain, webContents }, { sender, receiver, failure }) => {
          if (!('_invokeHandlers' in ipcMain) || !(ipcMain._invokeHandlers instanceof Map)) {
            throw new Error('缺少测试调用入口')
          }
          const map: Map<
            string,
            (
              event: Electron.IpcMainInvokeEvent,
              ...args: unknown[]
            ) => Promise<{ ok?: boolean; accepted?: boolean }>
          > = ipcMain._invokeHandlers
          const save = 'app:await-before-unload-checkpoint'
          const install = 'updater:quitAndInstall'
          const original = map.get(save)
          const intercepted = map.get(install)
          const other = webContents.fromId(receiver)
          if (!original || !intercepted || !other) {
            throw new Error('缺少窗口保存或升级入口')
          }
          const marks: string[] = []
          const requestId = 'monica-e2e-other-window'
          map.set(save, async (event, ...args) => {
            if (event.sender.id === receiver) {
              marks.push('副窗保存失败')
              return { ok: false }
            }
            const result = await original(event, ...args)
            if (event.sender.id === sender && result.ok) {
              marks.push('主窗已保存')
            }
            return result
          })
          const reply = (event: Electron.IpcMainEvent, r: { requestId: string; ok: boolean }) => {
            if (event.sender.id !== receiver || r.requestId !== requestId) {
              return
            }
            marks.push(r.ok ? '意外保存' : '副窗拒绝')
            const main = webContents.fromId(sender)!
            main.send('updater:quitAndInstallAborted')
            main.send('updater:status', failure)
          }
          ipcMain.on('app:native-unload-prepared', reply)
          map.set(install, async (event) => {
            if (event.sender.id !== sender) {
              throw new Error('副窗不应发起更新')
            }
            setImmediate(() => other.send('app:prepare-native-unload', requestId, 'update'))
            return { accepted: true }
          })
          return {
            marks,
            restore: () => {
              map.set(save, original)
              map.set(install, intercepted)
              ipcMain.removeListener('app:native-unload-prepared', reply)
            }
          }
        },
        {
          sender,
          receiver,
          failure: {
            state: 'error',
            retryAction: 'install',
            version: '98.0.1',
            ...updaterCodedMessage('automaticInstallCheckpointFailed')
          }
        }
      )
      try {
        const main = await evidence(page, info)
        try {
          const alert = page
            .getByRole('complementary')
            .filter({ hasText: /所有窗口的重启准备|preparing all windows for restart/i })
          await main.check(
            blocked,
            '主窗已保存，副窗明确返回失败。主窗提示未能完成所有窗口的重启准备，可以重试，不能强制放弃。',
            alert,
            async () => {
              await card.restart.click()
              await expect
                .poll(() => gate.evaluate((g) => g.marks))
                .toEqual(['主窗已保存', '副窗保存失败', '副窗拒绝'])
              await expect(alert).toBeVisible()
              await expect(alert.getByRole('button', { name: /^(重试|Try Again)$/i })).toBeEnabled()
              await expect(
                page.getByRole('button', {
                  name: /强制重启升级|Force Restart to Update|放弃未保存|Discard Unsaved/i
                })
              ).toHaveCount(0)
              await expect(first.lines).toContainText('MainNote')
              return '两窗保存结果不同，主窗没有强制重启或放弃按钮。'
            },
            ['M006/windows/blocked', 'M006/windows/unlock']
          )
        } finally {
          await main.close()
        }
        const view = await evidence(child, info)
        try {
          await view.check(
            unlock,
            '副窗原文可追加，主窗保留自己的原文，两个窗口没有串写。',
            second.lines,
            async () => {
              await expect(second.lines).toContainText('OtherNote')
              await second.append('More')
              await expect(second.lines).toContainText('OtherNoteMore')
              await expect(second.lines).not.toContainText('MainNote')
              await expect(first.lines).toContainText('MainNote')
              await expect(first.lines).not.toContainText('OtherNote')
              return '副窗能继续输入并保留 OtherNoteMore，主窗仍是 MainNote。'
            },
            ['M006/windows/unlock']
          )
        } finally {
          await view.close()
        }
      } finally {
        await gate.evaluate((g) => {
          g.restore()
        })
        await gate.dispose()
      }
    } finally {
      await closeWindowByKey(electronApp, key)
    }
  }
)

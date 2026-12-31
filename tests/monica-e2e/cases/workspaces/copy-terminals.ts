import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { z } from 'zod'
import { GOLDEN_STUB_READY_MARKER } from '../../../e2e/app-fixtures/golden-stub-agent'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { waitForTerminalOutput } from '../../../e2e/terminal/layout/terminal-pane-operations'
import type { evidence } from '../../support/evidence'
import { selectMain } from '../../support/paired-worktree'
import { git } from '../../support/version-projects'

const startTerminal = '复制独立来源到后台终端，核对启动通知出现时的活动页和目标进程目录'
const openTerminal = '点击打开工作树，核对已启动的同一终端与标记'
const refuseTerminal = '从另一棵树复制，目标主机拒绝该副本的终端启动，核对失败通知和原会话'
export const terminalSteps = {
  'background/terminal': [startTerminal, openTerminal],
  'background/failure': refuseTerminal
}

export function installTerminal(bin: string) {
  const entry = path.join(bin, 'terminal.cjs')
  const file = path.join(bin, 'terminal.jsonl')
  const fixture = path.resolve('tests/e2e/fixtures/golden-stub-agent/golden-stub-agent.js')
  writeFileSync(
    entry,
    `
    if (require('node:fs').existsSync('copy-source.txt')) {
      require('node:fs').appendFileSync(${JSON.stringify(file)}, JSON.stringify(process.cwd())+'\\n')
    }
    require(${JSON.stringify(fixture)})
  `,
    { flag: 'wx' }
  )
  for (const name of ['codex', 'copy-terminal']) {
    writeFileSync(
      path.join(bin, `${name}.cmd`),
      `@echo off\r\n"${process.execPath}" "${entry}" %*\r\n`,
      { flag: 'wx' }
    )
  }
  return file
}

async function live(page: Page, tree: string) {
  const list = await page.evaluate(async (tree) => {
    const reply = await window.api.runtime.call({
      method: 'terminal.list',
      params: { worktree: `id:${tree}`, requireFreshPtyLiveness: true }
    })
    if (!reply.ok) {
      throw new Error('无法从目标机读取终端')
    }
    return reply.result
  }, tree)
  return z
    .object({
      terminals: z.array(
        z.object({
          connected: z.boolean(),
          ptyId: z.string().nullable(),
          worktreeId: z.string(),
          worktreePath: z.string()
        })
      )
    })
    .parse(list)
    .terminals.filter((t) => t.connected || t.ptyId)
}

// Hold only a new local agent start under this test's copy root. A CLI exit happens
// after PTY creation and would exercise a different result from a rejected start.
async function intercept(app: ElectronApplication, base: string, known: string[], reject: boolean) {
  return app.evaluateHandle(
    ({ ipcMain }, { base, known, reject }) => {
      if (!('_invokeHandlers' in ipcMain) || !(ipcMain._invokeHandlers instanceof Map)) {
        throw new Error('没有测试应用 IPC 入口')
      }
      type Request = {
        cwd?: string
        worktreeId?: string
        launchAgent?: string
        connectionId?: string
      }
      const handlers: Map<string, (event: unknown, r: Request) => unknown> = ipcMain._invokeHandlers
      const spawn = handlers.get('pty:spawn')
      if (!spawn) {
        throw new Error('没有终端启动入口')
      }
      const events: { tree: string; cwd: string; denied: boolean }[] = []
      let resume!: () => void
      const gate = new Promise<void>((resolve) => {
        resume = resolve
      })
      const canonical = (s: string) => s.replaceAll('\\', '/').toLowerCase()
      handlers.set('pty:spawn', async (event, r) => {
        if (
          !r.worktreeId ||
          known.includes(r.worktreeId) ||
          !r.cwd ||
          r.connectionId ||
          !canonical(r.cwd).startsWith(`${canonical(base)}/`) ||
          r.launchAgent !== 'codex'
        ) {
          return spawn(event, r)
        }
        const record = { tree: r.worktreeId, cwd: r.cwd, denied: false }
        events.push(record)
        await gate
        if (reject) {
          record.denied = true
          throw new Error('M095 isolated terminal start refused')
        }
        return spawn(event, r)
      })
      return {
        events,
        resume,
        restore() {
          resume()
          handlers.set('pty:spawn', spawn)
        }
      }
    },
    { base, known, reject }
  )
}

export async function checkCopyTerminals(args: {
  page: Page
  host: Page
  app: ElectronApplication
  proof: Awaited<ReturnType<typeof evidence>>
  repo: string
  base: string
  env: string
  target: string
  sources: string
  file: string
  checkChat: () => Promise<void>
}) {
  const { page, host, app, proof, repo, base, env, target, sources, file, checkChat } = args
  await page.evaluate(async () => {
    const state = window.__store!.getState()
    await state.updateSettingsOrThrow({
      defaultTuiAgent: 'codex',
      agentDefaultSurface: 'terminal',
      agentCmdOverrides: { ...state.settings?.agentCmdOverrides, codex: 'copy-terminal' },
      nativeChatProviders: { claude: true, codex: false }
    })
  })
  const copies = () =>
    page.evaluate(
      (repo) =>
        (window.__store!.getState().worktreesByRepo[repo] ?? [])
          .filter((t) => !t.isMainWorktree)
          .map((t) => ({ id: t.id, path: t.path })),
      repo
    )
  const current = () => page.evaluate(() => window.__store!.getState().activeWorktreeId)
  const toast = page.locator('[data-sonner-toast]')
  const success = toast.filter({ hasText: '工作会话已启动' })
  const open = success.getByRole('button', { name: '打开工作树' })
  const error = toast.filter({ hasText: '目标工作会话未启动。' })
  const starts = () =>
    existsSync(file)
      ? readFileSync(file, 'utf8')
          .trim()
          .split(/\r?\n/)
          .map((line) => realpathSync.native(JSON.parse(line)))
      : []
  let previous: { tree: string; root: string; pty: string } | undefined
  for (const reject of [false, true]) {
    const marker = reject ? 'orange-refusal' : 'green-terminal'
    const dir = path.join(sources, marker)
    git(sources, 'clone', '--no-hardlinks', target, dir)
    git(dir, 'remote', 'set-url', 'origin', git(target, 'remote', 'get-url', 'origin'))
    writeFileSync(path.join(dir, 'copy-source.txt'), marker, { flag: 'wx' })
    const name = await host.evaluate(async (path) => {
      const result = await window.api.repos.add({ path })
      if ('error' in result) {
        throw new Error('未登记新的来源项目')
      }
      return result.repo.displayName
    }, dir)
    await selectMain(host, name, null)
    const tree = await selectMain(page, name, env)
    await expect(success).toHaveCount(0)
    await page
      .locator(`[data-worktree-sidebar] [role=option][data-worktree-id=${JSON.stringify(tree)}]`)
      .click({ button: 'right' })
    await page.getByRole('menuitem', { name: '复制到其他机器…', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '复制并继续' })
    await expect(dialog.getByRole('combobox', { name: '继续方式' })).toHaveValue('tree')
    await expect(dialog.locator('[data-agent-launch-picker-trigger]')).toContainText(/Codex/i)
    await expect(dialog.getByRole('combobox', { name: '来源会话' })).toHaveValue('')
    const known = (await copies()).map((t) => t.id)
    const gate = await intercept(app, base, known, reject)
    try {
      await proof.check(
        reject ? refuseTerminal : startTerminal,
        reject
          ? '已建树，启动被拒，有重试且无成功通知或活动会话，前两份副本保持不变。'
          : '收起弹窗显示进度。来源仍活动，目标进程已在副本中启动。',
        reject ? error : open,
        async () => {
          const observer = await page.evaluateHandle((tree) => {
            let switched = false
            const stop = window.__store!.subscribe((s) => {
              if (s.activeWorktreeId !== tree) {
                switched = true
              }
            })
            return { stop, switched: () => switched }
          }, tree)
          try {
            expect(await current()).toBe(tree)
            await dialog.getByRole('button', { name: '复制并启动', exact: true }).click()
            await expect(dialog).toBeHidden()
            await expect(toast.filter({ hasText: '正在启动工作会话' })).toBeVisible({
              timeout: 90000
            })
            await expect.poll(() => gate.evaluate((g) => g.events.length)).toBe(1)
            const added = (await copies()).filter((t) => !known.includes(t.id))
            expect(added).toHaveLength(1)
            const { id, path: folder } = added[0]
            const root = realpathSync.native(folder)
            const event = await gate.evaluate((g) => g.events[0])
            expect(event.tree).toBe(id)
            expect(realpathSync.native(event.cwd)).toBe(root)
            expect(readFileSync(path.join(root, 'copy-source.txt'), 'utf8')).toBe(marker)
            await expect(success).toHaveCount(0)
            await gate.evaluate((g) => g.resume())
            if (reject) {
              await expect(error.getByRole('button', { name: '重试' })).toBeVisible()
              expect(await gate.evaluate((g) => g.events[0].denied)).toBe(true)
              await expect(success).toHaveCount(0)
              expect(await live(page, id)).toEqual([])
              if (!previous) {
                throw new Error('缺少上一轮终端记录')
              }
              expect(await live(page, previous.tree)).toMatchObject([
                { connected: true, ptyId: previous.pty }
              ])
              expect(starts()).toEqual([previous.root])
              expect(readFileSync(path.join(previous.root, 'copy-source.txt'), 'utf8')).toBe(
                'green-terminal'
              )
            } else {
              await expect(open).toBeVisible({ timeout: 30000 })
              await open.hover()
              await expect.poll(starts, { timeout: 20000 }).toEqual([root])
              const rows = await live(page, id)
              expect(rows).toMatchObject([
                { worktreeId: id, connected: true, ptyId: expect.any(String) }
              ])
              expect(realpathSync.native(rows[0].worktreePath)).toBe(root)
              previous = { tree: id, root, pty: rows[0].ptyId! }
            }
            await checkChat()
            expect(await observer.evaluate((s) => s.switched())).toBe(false)
            return reject
              ? `来源 ${tree} 保持活动，副本 ${id} 被拒，原聊天和终端仍在。`
              : `来源 ${tree} 保持活动，副本 ${id} 已运行终端 ${previous?.pty}，实际目录与标记一致。`
          } finally {
            await observer.evaluate((s) => s.stop())
          }
        },
        [reject ? 'M095/background/failure' : 'M095/background/terminal']
      )
    } finally {
      await gate.evaluate((g) => g.restore())
    }
    if (!reject) {
      await proof.check(
        openTerminal,
        '进入同一终端，离线程序处于就绪状态。',
        page.locator('.xterm:visible').first(),
        async () => {
          if (!previous) {
            throw new Error('缺少目标终端')
          }
          expect(await current()).toBe(tree)
          await open.click()
          await expect.poll(current).toBe(previous.tree)
          await waitForTerminalOutput(page, GOLDEN_STUB_READY_MARKER, 20000)
          expect(await live(page, previous.tree)).toMatchObject([
            { connected: true, ptyId: previous.pty }
          ])
          return `通知打开 ${previous.tree}，原终端 ${previous.pty} 已就绪。`
        },
        ['M095/background/terminal']
      )
    }
  }
}

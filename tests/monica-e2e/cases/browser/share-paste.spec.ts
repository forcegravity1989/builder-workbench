import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { nativeChatScratchFolderFor } from '../../../../src/main/native-chat/conversation-files/native-chat-scratch-folder'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { SHARE_SERVER_URL } from '../../../../src/shared/workbench/share-server'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { openFileExplorer } from '../../../e2e/editor/file-explorer/file-explorer'
import { projectTest as test } from '../../support/project-links'
import { pointNotes } from '../../support/point-notes'
import { observedStep } from '../../support/observed-step'

const operations = [
  ['first', '首次生成链接，粘贴并打开初稿'],
  ['update', '修改标题后更新，粘贴并查看第二稿'],
  ['replace', '撤销旧地址再更新，粘贴并打开新地址'],
  ['clipboard', '禁止写入测试剪贴板后更新，查看发布结果和复制提示'],
  ['failed', '恢复剪贴板，阻断发布后再粘贴']
] as const

test.use({ trace: 'off', video: 'off', screenshot: 'off' })
test(
  'M107-02 · 分享和更新后能粘贴本次链接，复制或发布失败不覆盖原文',
  {
    annotation: [
      ...pointNotes(
        'M107',
        Object.fromEntries([
          ...operations.map(([id, action]) => [`copy/${id}`, action]),
          ['copy/missing', '提示缺图后继续分享，粘贴并打开正文']
        ])
      ),
      { type: '环境', description: '专用剪贴板' },
      {
        type: '场景',
        description:
          '从编辑器把手册初稿发给同事，修改后更新，分别遇到旧链接失效、复制失败和服务不可用。'
      },
      {
        type: '前提',
        description:
          'Windows 专用测试账号，剪贴板允许清空且已关闭历史和同步，分享请求只交给回环测试服务。'
      },
      {
        type: '范围',
        description:
          '实际粘贴并从私有测试服务读回正文。模拟系统剪贴板拒写和发布服务中断，缺图使用隔离聊天目录，未验外网或真实收件人。'
      }
    ]
  },
  async ({ workbenchPage: page, projects, electronApp: app }, info) => {
    test.skip(
      process.platform !== 'win32' ||
        process.env.MONICA_E2E_PRIVATE_DESKTOP !== '1' ||
        process.env.MONICA_E2E_TEST_CLIPBOARD !== '1',
      '需授权的隔离测试剪贴板'
    )
    info.setTimeout(180000)
    const { startTestServer } = createRequire(__filename)(
      '../../../../services/bw-share/test/helpers.mjs'
    )
    const server = await startTestServer()
    try {
      const base: string = server.base
      expect(new URL(base).hostname).toBe('127.0.0.1')
      const token: string = (await server.clientTokens.issue()).token
      const marker = randomUUID()
      const file = `draft-${marker}.html`
      const visualName = `visual-${marker}.html`
      // Route only this synthetic file to the disposable service. Never forward enrollment credentials.
      const probe = await app.evaluateHandle(
        ({ clipboard }, { base, token, origin, file, visualName }) => {
          const network = globalThis.fetch
          const copy = clipboard.writeText
          let rejectCopy = false
          let offline = false
          let rejected = 0
          let blocked = 0
          let current = ''
          let saved = 0
          const created = new Map<string, string>()
          clipboard.writeText = async (text, ...args) => {
            if (rejectCopy && text === current) {
              rejected++
              throw new Error('Test clipboard unavailable')
            }
            return copy.call(clipboard, text, ...args)
          }
          globalThis.fetch = async (input, init) => {
            const url = input instanceof Request ? input.url : String(input)
            if (url === `${origin}/api/client-tokens` && init?.method === 'POST') {
              return Response.json({ token, createdAt: new Date().toISOString() })
            }
            const deny = () => new Response(null, { status: 503 })
            if (!url.startsWith(`${origin}/api/shares`) || typeof init?.body !== 'string') {
              return deny()
            }
            const relative = url.slice(origin.length)
            const headers = new Headers(init.headers)
            const body = JSON.parse(init.body)
            if (
              (body.fileName !== file && body.fileName !== visualName) ||
              typeof body.content !== 'string'
            ) {
              return deny()
            }
            const create =
              relative === '/api/shares' &&
              init.method === 'POST' &&
              headers.get('x-upload-token') === token
            const update =
              init.method === 'PUT' &&
              /^\/api\/shares\/[\w-]+$/.test(relative) &&
              headers.get('x-edit-token') === created.get(relative)
            if (!create && !update) {
              return deny()
            }
            if (offline) {
              blocked++
              return deny()
            }
            const result = await network(base + relative, { ...init, redirect: 'error' })
            if (result.ok) {
              const data = await result.clone().json()
              if (create) {
                created.set(`/api/shares/${data.id}`, data.editToken)
              }
              current = data.url
              saved++
            }
            return result
          }
          return {
            begin: async (mode: string, control: string) => {
              rejectCopy = mode === 'clipboard'
              offline = mode === 'failed'
              await copy.call(clipboard, control)
              if ((await clipboard.readText()) !== control) {
                throw new Error('未写入对照文字')
              }
            },
            state: () => ({ current, rejected, blocked, saved }),
            revoke: async () => {
              const endpoint = `/api/shares/${current.slice(current.lastIndexOf('/') + 1)}`
              const edit = created.get(endpoint)
              if (!edit) {
                throw new Error('未找到当前测试链接')
              }
              const result = await network(base + endpoint, {
                method: 'DELETE',
                redirect: 'error',
                headers: { 'x-edit-token': edit }
              })
              return result.status
            },
            restore: async () => {
              globalThis.fetch = network
              clipboard.writeText = copy
              await clipboard.clear()
            }
          }
        },
        { base, token, origin: SHARE_SERVER_URL, file, visualName }
      )
      try {
        const draft = (n: number) =>
          `<html><title>${marker}-v${n}</title><body>draft ${n}</body></html>`
        await writeFile(path.join(projects.A, file), draft(1), { flag: 'wx' })
        await openFileExplorer(page)
        await page
          .locator('[data-orca-explorer-shell] [data-file-explorer-row]')
          .filter({ has: page.getByText(file, { exact: true }) })
          .click()
        const editor = page.locator('.monaco-editor:visible .view-lines')
        const publish = page.getByRole('button', { name: /^(分享为产物|Share as artifact)$/i })
        const panel = page.locator('[data-radix-popper-content-wrapper]:visible').filter({
          has: page.getByRole('button', {
            name: /生成链接|Generate link|更新已分享内容|Update shared|Update artifact/i
          })
        })
        const pasted = async () => {
          // A clean edit field reads the actual OS paste, independently of the copy notification.
          const input = await page.evaluateHandle(() => {
            const field = document.createElement('textarea')
            document.body.append(field)
            field.focus()
            return field
          })
          try {
            await page.keyboard.press('Control+v')
            return await input.evaluate((el) => el.value)
          } finally {
            await input.evaluate((el) => el.remove())
            await input.dispose()
          }
        }
        let previous = ''
        for (const [index, [mode, action]] of operations.entries()) {
          const n = index + 1
          if (index) {
            await editor.click()
            await page.keyboard.press('Control+a')
            await page.keyboard.insertText(draft(n))
          }
          await expect(editor).toContainText(`${marker}-v${n}`)
          if (mode === 'replace') {
            expect(await probe.evaluate((p) => p.revoke())).toBe(204)
            expect((await fetch(`${previous}/raw`, { redirect: 'error' })).status).toBe(404)
          }
          const success = page
            .locator('[data-sonner-toast]')
            .filter({ hasText: /已复制产物链接|Artifact link copied/i })
          await expect(success).toHaveCount(0, { timeout: 15000 })
          const control = randomUUID()
          await probe.evaluate((p, args) => p.begin(args.mode, args.control), { mode, control })
          await publish.click()
          await panel
            .getByRole('button', {
              name: index
                ? /更新已分享内容|Update shared|Update artifact/i
                : /生成链接|Generate link/i
            })
            .click()
          const failed = mode === 'failed',
            denied = mode === 'clipboard'
          const notice = page
            .locator('[data-sonner-toast]')
            .filter({
              hasText: failed
                ? /无法分享产物|分享失败|Could not share artifact/i
                : denied
                  ? /无法复制产物链接|Could not copy artifact link/i
                  : /已复制产物链接|Artifact link copied/i
            })
            .last()
          await expect
            .poll(async () => {
              const state = await probe.evaluate((p) => p.state())
              return failed ? state.blocked : state.saved
            })
            .toBe(failed ? 1 : n)
          await expect(notice).toBeVisible()
          if (failed || denied) {
            await expect(success).toHaveCount(0)
          }
          const state = await probe.evaluate((p) => p.state())
          expect(state.saved).toBe(failed ? 4 : n)
          expect(state.blocked).toBe(failed ? 1 : 0)
          expect(state.rejected).toBe(n >= 4 ? 1 : 0)
          const url = new URL(state.current)
          if (url.origin !== base || !/^\/s\/[\w-]+$/.test(url.pathname)) {
            throw new Error('分享地址不属于本轮回环服务')
          }
          await expect
            .poll(
              async () =>
                (await panel.locator('p[title]').filter({ hasText: base }).textContent()) ===
                state.current
            )
            .toBe(true)
          if (index) {
            expect(previous === state.current).toBe(mode !== 'replace')
          }
          const shot = await notice.screenshot()
          await page.keyboard.press('Escape')
          await expect(panel).toHaveCount(0)
          const value = await pasted()
          expect(value === (failed || denied ? control : state.current)).toBe(true)
          const address = failed || denied ? state.current : value
          expect((await fetch(address, { redirect: 'error' })).status).toBe(200)
          const raw = await fetch(`${address}/raw`, { redirect: 'error' })
          expect(raw.status).toBe(200)
          expect(await raw.text()).toContain(`${marker}-v${failed ? 4 : n}`)
          const expected = failed
            ? '提示发布失败，原链接仍是第四稿，粘贴内容未变。'
            : denied
              ? '第四稿已发布，面板保留地址，复制失败，粘贴内容未变。'
              : '粘贴的是服务本次返回的地址，能打开当前稿。'
          await observedStep(
            info,
            action,
            expected,
            failed
              ? '服务拒绝更新，粘贴仍为对照文字，服务器保留第四稿。'
              : denied
                ? '服务读回第四稿，系统拒写一次，面板有链接，粘贴为对照文字。'
                : `粘贴值与返回值一致，已打开第 ${n} 稿。`,
            [`M107/copy/${mode}`],
            shot
          )
          previous = state.current
        }
        expect(await probe.evaluate((p) => p.revoke())).toBe(204)
        // The editor only checks local images for a visual from a chat scratch folder.
        const root = await app.evaluate(({ app }) => app.getPath('userData'))
        expect(path.basename(root)).toMatch(/^workbench-e2e-userdata-/)
        const folder = nativeChatScratchFolderFor(root, marker)
        await mkdir(folder, { recursive: true })
        const visual = path.join(folder, visualName)
        await writeFile(
          visual,
          `<html><body>${marker}-report<img src="absent.png"></body></html>`,
          { flag: 'wx' }
        )
        await page.evaluate(
          ({ visual, visualName }) => {
            const s = window.__store!.getState()
            if (!s.activeWorktreeId) {
              throw new Error('缺少当前工作树')
            }
            s.openFile({
              worktreeId: s.activeWorktreeId,
              filePath: visual,
              relativePath: visualName,
              language: 'html',
              mode: 'edit'
            })
          },
          { visual, visualName }
        )
        await expect(editor).toContainText(`${marker}-report`)
        const control = randomUUID()
        await probe.evaluate((p, c) => p.begin('missing', c), control)
        await publish.click()
        await panel.getByRole('button', { name: /生成链接|Generate link/i }).click()
        const held = page
          .locator('[data-radix-popper-content-wrapper]:visible')
          .filter({ hasText: 'absent.png' })
        await expect(held).toBeVisible()
        const prior = await probe.evaluate((p) => p.state())
        expect(prior.saved).toBe(4)
        expect(
          await app.evaluate(
            async ({ clipboard }, controlForCheck) =>
              (await clipboard.readText()) === controlForCheck,
            control
          )
        ).toBe(true)
        await held.getByRole('button', { name: /继续分享|Continue sharing/i }).click()
        const copied = page
          .locator('[data-sonner-toast]')
          .filter({ hasText: /已复制产物链接|Artifact link copied/i })
          .last()
        await expect(copied).toBeVisible()
        const shot = await copied.screenshot()
        const now = await probe.evaluate((p) => p.state())
        expect(now.saved).toBe(5)
        expect(now.current !== prior.current && new URL(now.current).origin === base).toBe(true)
        await page.keyboard.press('Escape')
        await expect(panel).toHaveCount(0)
        expect((await pasted()) === now.current).toBe(true)
        const raw = await fetch(`${now.current}/raw`, { redirect: 'error' })
        expect(raw.status).toBe(200)
        expect(await raw.text()).toContain(`${marker}-report`)
        await observedStep(
          info,
          '打开缺图的聊天网页，查看缺图提示后继续分享并粘贴',
          '确认前不发布，确认后可粘贴本次新地址，打开仍有正文。',
          '提示中有缺失图片名，确认前未发布也未复制。继续后粘贴值与新地址相同，读回正文。',
          ['M107/copy/missing'],
          shot
        )
        expect(await probe.evaluate((p) => p.revoke())).toBe(204)
      } finally {
        await probe.evaluate((p) => p.restore())
      }
    } finally {
      await server.close()
    }
  }
)

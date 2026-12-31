import type { ElectronApplication, Page } from '@playwright/test'
import { z } from 'zod'
import { SHARE_SERVER_URL } from '../../../../src/shared/workbench/share-server'
import { expect } from '../../../e2e/app-fixtures/workbench-app'

// Only these disposable Electron processes use this route. Their handlers die with each profile.
export async function routeCopies(app: ElectronApplication, base: string, token: string) {
  expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
  return app.evaluateHandle(
    ({ ipcMain }, options) => {
      const network = globalThis.fetch
      const state = { uploads: 0, copied: '', creates: 0 }
      globalThis.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input)
        if (url === `${options.origin}/api/client-tokens` && init?.method === 'POST') {
          return Response.json({ token: options.token, createdAt: new Date().toISOString() })
        }
        const relative = url.slice(options.origin.length)
        if (
          !url.startsWith(`${options.origin}/api/bot-shares`) ||
          !/^\/api\/bot-shares(?:\/bw_[a-f0-9]{32}(?:\/archive)?(?:\?versionId=[\w-]+)?)?$/.test(
            relative
          )
        ) {
          return new Response(null, { status: 503 })
        }
        if (init?.method === 'POST') {
          state.uploads++
        }
        const supplied = new Headers(init?.headers).get('x-upload-token')
        if (supplied && supplied !== options.token) {
          throw new Error('拒绝转发非本轮授权')
        }
        return network(options.base + relative, { ...init, redirect: 'error' })
      }
      ipcMain.removeHandler('clipboard:writeText')
      ipcMain.handle('clipboard:writeText', (_event, value: string) => {
        state.copied = value
      })
      if (!('_invokeHandlers' in ipcMain) || !(ipcMain._invokeHandlers instanceof Map)) {
        throw new Error('缺少本机运行时入口')
      }
      type Call = { method: string; params?: { fromShare?: unknown; takingOver?: boolean } }
      const handlers: Map<string, (ev: unknown, r: Call) => unknown> = ipcMain._invokeHandlers
      const original = handlers.get('runtime:call')
      if (!original) {
        throw new Error('无法隔离首次问候')
      }
      handlers.set('runtime:call', (event, call) => {
        if (call.method === 'bots.create') {
          // The real fromShare installer runs before takingOver suppresses the model greeting.
          if (!call.params?.fromShare && !call.params?.takingOver) {
            throw new Error('不允许启动模型')
          }
          if (call.params?.fromShare) {
            state.creates++
            return original(event, { ...call, params: { ...call.params, takingOver: true } })
          }
        }
        return original(event, call)
      })
      return state
    },
    { origin: SHARE_SERVER_URL, base, token }
  )
}

export async function rpc(page: Page, method: string, params?: Record<string, unknown>) {
  return page.evaluate(
    async ({ method, params }) => {
      const response = await window.api.runtime.call({ method, params })
      if (!response.ok) {
        throw new Error(`${method} ${response.error.code}`)
      }
      return response.result
    },
    { method, params }
  )
}

const bot = z.object({
  id: z.string().min(1),
  name: z.string(),
  folder: z
    .string()
    .regex(/^[^/\\]+$/)
    .refine((s) => s !== '.' && s !== '..'),
  sharedFrom: z.object({ shareId: z.string(), versionId: z.string() }).optional()
})
export async function roster(page: Page) {
  return z.object({ bots: bot.array() }).parse(await rpc(page, 'bots.list')).bots
}

export async function updateLink(
  page: Page,
  botId: string,
  shareId: string,
  expectedVersionId: string
) {
  const { candidate } = z
    .object({ candidate: z.object({ candidateId: z.string() }) })
    .parse(await rpc(page, 'bots.share.prepare', { botId }))
  const published = await rpc(page, 'bots.share.publish', {
    botId,
    candidateId: candidate.candidateId,
    link: { shareId, expectedVersionId }
  })
  expect(published).toMatchObject({ status: 'ok', value: { share: { id: shareId } } })
}

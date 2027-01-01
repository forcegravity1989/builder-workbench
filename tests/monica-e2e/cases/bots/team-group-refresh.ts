import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import type { ElectronApplication } from '@stablyai/playwright-test'
import { z } from 'zod'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { createStructuredAgentSessionOperationId } from '../../../../src/shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { structuredAgentSessionMessageSendMutation } from '../../../../src/shared/agent-session/requests/structured-agent-session-send-mutation'

export async function owner(page: Page, method: string, params: Record<string, unknown> = {}) {
  return page.evaluate(
    async ({ method, params }) => {
      const result = await window.api.runtime.call({ method, params })
      if (!result.ok) {
        throw new Error(`${method} ${result.error.code}`)
      }
      return result.result
    },
    { method, params }
  )
}

// Hold only a real reply that includes the renamed private bot. Never inject a list or alter its contents.
export async function holdList(
  app: ElectronApplication,
  selector: string,
  privateId: string,
  marker: string,
  team: string
) {
  return app.evaluateHandle(
    ({ ipcMain, app }, { selector, privateId, marker, team }) => {
      if (
        app.isPackaged ||
        !process.env.ORCA_E2E_USER_DATA_DIR ||
        !('_invokeHandlers' in ipcMain) ||
        !(ipcMain._invokeHandlers instanceof Map)
      ) {
        throw new Error('需要隔离测试桌面的调用入口')
      }
      type Request = { selector: string; method: string; timeoutMs?: number }
      type Answer = { ok: boolean; result?: { bots?: { id: string; name: string }[] } }
      const handlers: Map<string, (e: unknown, r: Request) => Promise<Answer>> =
        ipcMain._invokeHandlers
      const channel = 'runtimeEnvironments:call'
      const original = handlers.get(channel)
      if (!original) {
        throw new Error('未注册远端调用')
      }
      let release!: () => void
      const wait = new Promise<void>((resolve) => {
        release = resolve
      })
      let resume!: () => void
      const next = new Promise<void>((resolve) => {
        resume = resolve
      })
      const state = { held: false, overlap: false, released: false, fresh: false }
      handlers.set(channel, async (e, r) => {
        if (r.selector !== selector || r.method !== 'bots.list' || r.timeoutMs !== 30000) {
          return original(e, r)
        }
        if (state.held && !state.released) {
          state.overlap = true
        }
        const after = state.released
        const answer = await original(e, r)
        const bots = answer.ok ? answer.result?.bots : undefined
        if (
          !state.held &&
          bots?.some((b) => b.id === privateId && b.name === marker) &&
          bots.some((b) => b.id === team)
        ) {
          state.held = true
          await wait
          state.released = true
        } else if (after && bots?.length === 1 && bots[0].id === team) {
          state.fresh = true
          await next
        }
        return answer
      })
      return {
        state,
        release,
        resume,
        restore: () => {
          resume()
          handlers.set(channel, original)
          release()
        }
      }
    },
    { selector, privateId, marker, team }
  )
}

// The user's desktop cannot author an item. Run the compiled CLI from the actual bot chat process.
export function itemLauncher(root: string, userData: string) {
  const cli = resolve('out/cli/index.js')
  expect(existsSync(cli), '需同一版 build:cli 产物').toBe(true)
  const launcher = join(root, 'stub-bin', 'add-item.cjs')
  const wrapper = join(root, 'stub-bin', 'add-item.cmd')
  const log = join(root, 'item-test.jsonl')
  for (const file of [launcher, log, process.execPath]) {
    expect(file).toMatch(/^[a-z]:[\\a-zA-Z0-9_. -]+$/i)
  }
  const token = `item-${randomUUID()}`
  writeFileSync(
    launcher,
    `
 const {execFileSync}=require('node:child_process')
 let handled=false
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
   const frame=JSON.parse(line)
   if(handled||frame.type!=='user')return
   const title=JSON.stringify(frame.message).match(/${token}-[12]/)?.[0]
   if(!title)return
   handled=true
   execFileSync(process.execPath,[${JSON.stringify(cli)},'bot','item','add','--title',title,'--json'],{
     env:{...process.env,ORCA_USER_DATA_PATH:${JSON.stringify(userData)},ORCA_DEV_CLI_INVOCATION:'1'},
     windowsHide:true,stdio:'ignore',timeout:25000
   })
 })
 require(${JSON.stringify(resolve('tests/e2e/fixtures/structured-claude-stub.cjs'))})
 `,
    { flag: 'wx' }
  )
  writeFileSync(wrapper, `@echo off\r\n"${process.execPath}" "${launcher}" "${log}" %*\r\n`, {
    flag: 'wx'
  })
  return { token, command: `"${wrapper}"` }
}

export async function addItem(page: Page, botId: string, title: string) {
  const { sessionId } = z
    .object({ sessionId: z.string().min(1) })
    .parse(await owner(page, 'bots.chat.open', { botId }))
  const {
    page: { fence }
  } = z
    .object({ ok: z.literal(true), page: z.object({ fence: z.number() }) })
    .parse(await owner(page, 'agentSession.history', { sessionId, direction: 'tail', limit: 20 }))
  const mutation = structuredAgentSessionMessageSendMutation({
    sessionId,
    clientOperationId: createStructuredAgentSessionOperationId(randomUUID),
    expectedRuntimeFence: fence,
    optionsAgent: 'claude',
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: title }] }
  })
  expect(
    await page.evaluate(
      (params) => window.api.runtime.call({ method: 'agentSession.send', params }),
      mutation
    )
  ).toMatchObject({ ok: true, result: { ok: true } })
  const read = () => owner(page, 'bots.items.owner.list', { botId })
  await expect.poll(read, { timeout: 60000 }).toMatchObject({
    items: [{ title, owner: { botId }, chat: { id: sessionId }, status: 'planned' }]
  })
  const item = z
    .object({ items: z.array(z.object({ uid: z.string().min(1), title: z.string() })) })
    .parse(await read()).items[0]
  return async () =>
    expect(await read()).toMatchObject({
      items: [{ ...item, title, owner: { botId }, chat: { id: sessionId } }]
    })
}

export async function listen(page: Page, selector: string) {
  const probe = await page.evaluateHandle(async (selector) => {
    let ready = false
    let invalid = false
    let count = 0
    const subscription = await window.api.runtimeEnvironments.subscribe(
      { selector, method: 'runtime.clientEvents.subscribe', params: {}, timeoutMs: 30000 },
      {
        onResponse(response) {
          if (!response.ok) {
            invalid = true
            return
          }
          const e = response.result
          if (!e || typeof e !== 'object' || !('type' in e)) {
            return
          }
          if (e.type === 'ready') {
            ready = true
          }
          if (e.type === 'end') {
            invalid = true
          }
          if (e.type === 'botsChanged') {
            count++
            if (Object.keys(e).length !== 1) {
              invalid = true
            }
          }
        },
        onError() {
          invalid = true
        },
        onClose() {
          invalid = true
        }
      }
    )
    return { status: () => ({ ready, invalid, count }), stop: () => subscription.unsubscribe() }
  }, selector)
  await expect.poll(() => probe.evaluate((p) => p.status().ready)).toBe(true)
  return {
    count: async () => {
      const status = await probe.evaluate((p) => p.status())
      expect(status.invalid).toBe(false)
      return status.count
    },
    close: () => probe.evaluate((p) => p.stop())
  }
}

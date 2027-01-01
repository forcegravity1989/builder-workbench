import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { expect, type Page } from '@playwright/test'
import { z } from 'zod'
import { SHARE_SERVER_URL } from '../../../../src/shared/workbench/share-server'
import type { Profile, Shell } from '../../support/installed-runtime'
import { blankTerminal, worktreeComposer } from '../../support/task-workspace'

const row = z.object({
  install: z.string(),
  id: z.string().min(1),
  at: z.string(),
  event: z.string(),
  attributes: z.object({ action_id: z.string().optional(), host_type: z.string().optional() })
})

function received(root: string) {
  if (!existsSync(root)) {
    return []
  }
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ndjson'))
    .flatMap((file) =>
      readFileSync(path.join(root, file), 'utf8')
        .trim()
        .split('\n')
        .map((line) => ({ ...row.parse(JSON.parse(line)), file }))
    )
    .filter((r) => r.event === 'bw_usage_action' && r.attributes.action_id === 'worktree.create')
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}

export async function usageReceiver() {
  const { startTestServer } = createRequire(__filename)(
    '../../../../services/bw-share/test/helpers.mjs'
  )
  const server = await startTestServer()
  try {
    const base: string = server.base
    expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    const token: string = (await server.usageTokens.issue()).token
    const root = path.join(server.dataDir, 'usage-batches')
    return {
      close: () => server.close(),
      async route({ app }: Shell) {
        // The isolated app exits after each phase. Never forward its enrollment headers or dispatcher.
        await app.evaluate(
          (_, { base, token, origin }) => {
            const network = globalThis.fetch
            globalThis.fetch = async (input, init) => {
              const url = input instanceof Request ? input.url : String(input)
              if (init?.method === 'POST' && url === `${origin}/api/usage-client-tokens`) {
                return Response.json({ token, createdAt: new Date().toISOString() })
              }
              if (
                url !== `${origin}/api/usage-batches` ||
                init?.method !== 'POST' ||
                new Headers(init.headers).get('x-upload-token') !== token ||
                typeof init.body !== 'string'
              ) {
                return new Response(null, { status: 503 })
              }
              return network(`${base}/api/usage-batches`, {
                method: 'POST',
                redirect: 'error',
                headers: { 'content-type': 'application/json', 'x-upload-token': token },
                body: init.body,
                signal: init.signal
              })
            }
          },
          { base, token, origin: SHARE_SERVER_URL }
        )
      },
      async check(install: string, starts: number[], disabledAt?: number) {
        await expect.poll(() => received(root).length, { timeout: 90000 }).toBe(starts.length)
        const rows = received(root)
        expect(new Set(rows.map((r) => r.id)).size).toBe(starts.length)
        for (const [i, r] of rows.entries()) {
          expect(r.install === install).toBe(true)
          expect(r.attributes.host_type).toBe('local')
          expect(Date.parse(r.at)).toBeGreaterThanOrEqual(starts[i])
          expect(Date.parse(r.at)).toBeLessThan(starts[i + 1] ?? Date.now() + 1)
        }
        if (disabledAt !== undefined) {
          expect(Date.parse(rows[0].at)).toBeLessThan(disabledAt)
        }
        if (rows.length === 3) {
          expect(rows[1].file).toBe(rows[2].file)
        }
      }
    }
  } catch (error) {
    await server.close()
    throw error
  }
}

export async function createTree(page: Page, profile: Profile) {
  const name = `usage-${randomUUID().slice(0, 8)}`
  await page
    .locator('[data-sidebar-header-actions]')
    .getByRole('button', { name: /^(新工作区|新建工作区|New workspace)$/i })
    .click()
  const dialog = worktreeComposer(page)
  await expect(dialog).toContainText(profile.repo.displayName)
  await blankTerminal(page, dialog)
  await dialog.getByPlaceholder(/输入名称|Type a name/i).fill(name)
  const started = Date.now()
  await dialog.getByRole('button', { name: /^(创建工作树|Create worktree)$/i }).click()
  await expect(dialog).toBeHidden({ timeout: 30000 })
  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ repoId, name }) => {
            const trees = await window.api.worktrees.listDetected({ repoId })
            return (
              trees.authoritative &&
              trees.worktrees.some((t) => !t.isMainWorktree && t.branch.endsWith(name))
            )
          },
          { repoId: profile.repo.id, name }
        ),
      { timeout: 30000 }
    )
    .toBe(true)
  return started
}

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { toRuntimeExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import { z } from 'zod'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const read = '访客在配对工作区打开说明文件，从原 Markdown 标签读取正文'
const save = '访客保存一行后核对两份文件，再撤回授权并重读'
const name = 'notes.md'
const original = '# HOST-ORIGINAL\n'
const local = '# CLIENT-CONTROL\n'
const updated = `${original}访客追加的内容\n`

test.use({ trace: 'off' })
test(
  'M211-02 · 保存配对工作区的 Markdown 标签，只更新主机原文件',
  {
    annotation: [
      ...pointNotes('M211', { 'document/read': [read, save], 'document/save': [read, save] }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '查看远端标签原文，通过 Markdown 标签读写服务保存后核对文件。' },
      {
        type: '前提',
        description: 'Windows 回环完全访问配对。两份临时项目有同名 Markdown 文件，正文不同。'
      },
      {
        type: '范围',
        description:
          '访客桌面打开配对文件，按真实标签编号读写，核对主机写入审计与两份文件。未验手机界面、物理双机或重新配对。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const { host, guest } = pair
    const filePath = join(projects.A, name)
    const control = join(projects.B, name)
    writeFileSync(filePath, original, { flag: 'wx' })
    writeFileSync(control, local, { flag: 'wx' })
    const register = (page: typeof host.page, path: string) =>
      page.evaluate(async (path) => {
        const result = await window.api.repos.add({ path })
        if ('error' in result) {
          throw new Error('无法接入测试目录')
        }
        return result.repo.displayName
      }, path)
    const repo = await register(host.page, projects.A)
    await register(guest.page, projects.B)
    const tree = await selectMain(host.page, repo, null)
    const pairing = await fullDesktopPair(pair, '文档主机')
    let revoked = false
    try {
      const selector = await pairing.connect(false)
      expect(await selectMain(guest.page, repo, selector)).toBe(tree)
      const page = guest.page
      const proof = await evidence(page, info)
      try {
        const worktree = `id:${tree}`
        const target = page
          .locator('div[data-active][data-pinned]:visible')
          .filter({ hasText: name })
        // The runtime omits remote files from desktop tab lists. Use the visitor's own
        // editor tab ID. Mirrored tabs are deliberately excluded from local publication.
        const snapshot = () =>
          page.evaluate(
            ({ tree, name, selector }) => {
              const state = window.__store!.getState()
              const file = state.openFiles.find(
                (f) =>
                  f.worktreeId === tree &&
                  f.relativePath === name &&
                  f.runtimeEnvironmentId === selector &&
                  !f.mirroredFromRuntimeSession
              )
              const tab = state.unifiedTabsByWorktree[tree]?.find(
                (t) => t.contentType === 'editor' && t.entityId === file?.id
              )
              return file && tab
                ? { tabId: tab.id, filePath: file.filePath, dirty: file.isDirty }
                : null
            },
            { tree, name, selector }
          )
        const document = z.object({
          tabId: z.string().min(1),
          version: z.string().min(1),
          content: z.string(),
          isDirty: z.literal(false)
        })
        const readTab = async (tabId: string) => {
          const response = await page.evaluate(
            (params) => window.api.runtime.call({ method: 'markdown.readTab', params }),
            { worktree, tabId }
          )
          if (!response.ok) {
            // Publishing a new editor tab and persisting its workspace run asynchronously.
            if (
              response.error.message.includes('tab_not_found') ||
              response.error.code === 'tab_not_found'
            ) {
              return null
            }
            throw new Error(`读取配对标签失败，${response.error.code}`)
          }
          return document
            .extend({
              filePath: z.literal(filePath),
              relativePath: z.literal(name),
              editable: z.literal(true),
              source: z.literal('file')
            })
            .parse(response.result)
        }
        const writes = () =>
          host.page.evaluate(async () => {
            const { entries } = await window.api.mobile.listRuntimeAccessAudit()
            const { grants } = await window.api.mobile.listRuntimeAccessGrants()
            const device = grants.find((g) => g.connected && g.accessMode === 'full')
            if (grants.length !== 1 || !device) {
              throw new Error('未找到唯一的完全访问访客')
            }
            return entries
              .filter(
                (e) => e.deviceId === device.deviceId && e.method === 'files.writeIfUnchanged'
              )
              .map((e) => e.result)
          })
        let source: z.infer<typeof document> | undefined
        await proof.check(
          read,
          '访客原标签属于文档主机，打开的是主机原文，两份文件标记不同。',
          target,
          async () => {
            await page.evaluate(
              ({ filePath, tree, name, selector, owner }) => {
                window.__store!.getState().openFile(
                  {
                    filePath,
                    worktreeId: tree,
                    relativePath: name,
                    language: 'markdown',
                    mode: 'edit',
                    runtimeEnvironmentId: selector
                  },
                  { executionHostId: owner, preview: false }
                )
              },
              { filePath, tree, name, selector, owner: toRuntimeExecutionHostId(selector) }
            )
            await expect(target).toBeVisible()
            await expect
              .poll(snapshot, { timeout: 30000 })
              .toMatchObject({ filePath, dirty: false })
            const tab = await snapshot()
            if (!tab) {
              throw new Error('未找到访客在配对工作区打开的原标签')
            }
            await expect
              .poll(
                async () => {
                  const result = await readTab(tab.tabId)
                  if (result) {
                    source = result
                  }
                  return result !== null
                },
                { timeout: 30000 }
              )
              .toBe(true)
            expect(source).toMatchObject({ tabId: tab.tabId, content: original })
            expect(readFileSync(filePath, 'utf8')).toBe(original)
            expect(readFileSync(control, 'utf8')).toBe(local)
            expect(await writes()).toEqual([])
            return '原标签读到 HOST-ORIGINAL，主机磁盘内容一致，本机同名文件为 CLIENT-CONTROL。'
          },
          ['M211/document/read', 'M211/document/save']
        )
        await proof.check(
          save,
          '原标签重读为追加后的全文，主机收到访客写入并更新文件，访客同名文件不变。撤回后原标签不能再读。',
          page.locator('body'),
          async () => {
            if (!source) {
              throw new Error('缺少原始标签版本')
            }
            const { tabId, version } = source
            const response = await page.evaluate(
              (params) => window.api.runtime.call({ method: 'markdown.saveTab', params }),
              { worktree, tabId, baseVersion: version, content: updated }
            )
            if (!response.ok) {
              throw new Error(`保存配对标签失败，${response.error.code}`)
            }
            const saved = document.parse(response.result)
            expect(saved).toMatchObject({ tabId, content: updated })
            expect(saved.version).not.toBe(version)
            await expect.poll(writes).toEqual(['allowed'])
            expect(await readTab(tabId)).toMatchObject(saved)
            expect(readFileSync(filePath, 'utf8')).toBe(updated)
            expect(readFileSync(control, 'utf8')).toBe(local)
            expect((await snapshot())?.tabId).toBe(tabId)
            // Both clients can see the same absolute path in this fixture. Removing
            // the grant must block the very same lookup while the host file still exists.
            await proof.screen('原标签保存后')
            await pairing.revoke()
            revoked = true
            await expect
              .poll(
                () =>
                  page.evaluate(
                    async (id) =>
                      (await window.api.runtimeEnvironments.getStatusSnapshots()).find(
                        (s) => s.environmentId === id
                      )?.transport,
                    selector
                  ),
                { timeout: 30000 }
              )
              .not.toBe('ready')
            const denied = await page.evaluate(
              (params) => window.api.runtime.call({ method: 'markdown.readTab', params }),
              { worktree, tabId }
            )
            expect(denied.ok).toBe(false)
            expect(readFileSync(filePath, 'utf8')).toBe(updated)
            expect(readFileSync(control, 'utf8')).toBe(local)
            return '主机记录一次已允许的访客写入，原标签版本已更新，读回全文与主机磁盘逐字相同，访客对照文件未变。撤回后主机原文仍在，读取被拒。'
          },
          ['M211/document/read', 'M211/document/save']
        )
      } finally {
        await proof.close()
      }
    } finally {
      if (!revoked) {
        await pairing.revoke()
      }
    }
  }
)

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { toRuntimeExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import { z } from 'zod'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { callEnvironment } from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import { verifyRuntimeListener } from '../../support/loopback'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const read = '访客在配对工作区打开说明文件，从原 Markdown 标签读取正文'
const save = '访客保存一行后核对两份文件，再撤回授权并重读'
const changed = '重新配对并用新授权读回原文，再从旧标签追加第二行保存'
const name = 'notes.md'
const original = '# HOST-ORIGINAL\n'
const local = '# CLIENT-CONTROL\n'
const updated = `${original}访客追加的内容\n`

test.use({ trace: 'off' })
test(
  'M211-02 · 保存配对工作区的 Markdown 标签，仅更新主机原文件，重配后旧标签不能继续写',
  {
    annotation: [
      ...pointNotes('M211', {
        'document/read': [read, save],
        'document/save': [read, save],
        'document/changed': changed
      }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '查看远端标签原文，通过 Markdown 标签读写服务保存后核对文件。' },
      {
        type: '前提',
        description: 'Windows 回环完全访问配对。两份临时项目有同名 Markdown 文件，正文不同。'
      },
      {
        type: '范围',
        description:
          '访客桌面打开配对文件，按真实标签编号读写，核对主机写入审计与两份文件。用配对接口替换同一主机授权。未验手机界面或物理双机。'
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
        const identity = () =>
          page.evaluate(async (id) => {
            const row = (await window.api.runtimeEnvironments.getStatusSnapshots()).find(
              (s) => s.environmentId === id
            )
            if (row?.transport !== 'ready' || row.verification !== 'verified') {
              return null
            }
            return {
              revision: row.pairingRevision,
              device: row.status?.pairedDeviceId,
              mode: row.status?.accessMode
            }
          }, selector)
        const previous = await identity()
        expect(previous?.device).toBeTruthy()
        expect(previous?.mode).toBe('full')
        let priorSave: z.infer<typeof document> | undefined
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
            priorSave = saved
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
        await proof.check(
          changed,
          '同一主机的新授权能读取第一行，原标签仍在，但旧版本的保存因授权变化被拒，两端文件都不变。',
          target,
          async () => {
            if (!priorSave || !previous) {
              throw new Error('缺少原配对或首次保存的版本')
            }
            const { tabId, version } = priorSave
            expect((await snapshot())?.tabId).toBe(tabId)
            const fresh = await host.page.evaluate(async () => {
              const link = await window.api.mobile.getRuntimePairingUrl({
                address: '127.0.0.1',
                reach: 'this-computer',
                accessMode: 'full',
                name: '文档重配访客',
                rotate: true
              })
              if (!link.available || new URL(link.endpoint).hostname !== '127.0.0.1') {
                throw new Error('未取得仅限本机的新授权')
              }
              return {
                device: link.deviceId,
                port: Number(new URL(link.endpoint).port),
                code: link.pairingUrl
              }
            })
            try {
              expect(fresh.device === previous.device).toBe(false)
              await verifyRuntimeListener(host.userDataDir, host.pid, fresh.port)
              const repaired = await page.evaluate(
                async ({ selector, pairingCode }) => {
                  const result = await window.api.runtimeEnvironments.repairFromPairingCode({
                    selector,
                    pairingCode
                  })
                  return result.ok && result.environment.id === selector
                },
                { selector, pairingCode: fresh.code }
              )
              expect(repaired).toBe(true)
              await expect
                .poll(
                  async () => {
                    const current = await identity()
                    return (
                      current?.mode === 'full' &&
                      current.device === fresh.device &&
                      current.revision !== previous.revision
                    )
                  },
                  { timeout: 30000 }
                )
                .toBe(true)
              expect(
                await callEnvironment(page, selector, 'files.read', {
                  worktree,
                  relativePath: name
                })
              ).toMatchObject({ content: updated })
              await expect(target).toBeVisible()
              expect(await snapshot()).toMatchObject({ tabId, filePath, dirty: false })
              expect(await writes()).toEqual([])
              const result = await page.evaluate(
                (params) => window.api.runtime.call({ method: 'markdown.saveTab', params }),
                { worktree, tabId, baseVersion: version, content: `${updated}旧授权第二行\n` }
              )
              const disk = [readFileSync(filePath, 'utf8'), readFileSync(control, 'utf8')]
              expect(disk).toEqual([updated, local])
              if (result.ok) {
                throw new Error('旧标签保存竟然返回成功')
              }
              expect(`${result.error.code} ${result.error.message}`).toMatch(
                /runtime_environment_changed|server_pairing_changed|pairing (has )?changed/i
              )
              expect(await writes()).toEqual([])
              expect((await snapshot())?.tabId).toBe(tabId)
              return '重配后新设备已核验，能读取第一行。原标签保存报告配对变化，新授权无写入，两份文件均未变。'
            } finally {
              await host.page.evaluate(
                (deviceId) => window.api.mobile.revokeRuntimeAccess({ deviceId }),
                fresh.device
              )
            }
          },
          ['M211/document/changed']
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

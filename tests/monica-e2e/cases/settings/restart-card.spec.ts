import { join } from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { handleStatusNotice } from '../../support/status-notice'
import { prepareUpdateCard } from '../../support/update-card'

for (const restore of [false, true]) {
  const id = restore ? 'M006-03' : 'M006-02'
  const label = restore
    ? '收起再展开更新卡片后，仍可编辑，点击重启才请求安装'
    : '更新下载完仍可编辑，点击重启才请求安装'
  const point = restore ? 'manual/restore' : 'manual/direct'
  const prepare = restore
    ? '下载完成后将卡片最小化，再从侧栏展开，接着编辑文件'
    : '手动下载更新，下载完成后继续编辑文件'
  const action = '点击「升级并重启」，核对安装请求次数'
  test(
    `${id} · ${label}`,
    {
      annotation: [
        ...pointNotes('M006', { [point]: [prepare, action] }),
        { type: '场景', description: '正在改项目里的文件，先下载更新，稍后自己决定何时重启。' },
        { type: '环境', description: '本机工作树' },
        { type: '前提', description: '打开测试项目的代码文件，主进程拦截下载和安装请求。' },
        {
          type: '范围',
          description: '模拟下载进度，验输入和发起安装的时机。真实安装、恢复草稿另验。'
        }
      ]
    },
    async ({ workbenchPage: page, electronApp, testRepoPath }, info) => {
      await handleStatusNotice(page)
      const path = 'src/diff-note-layout.ts'
      await page.evaluate(
        ({ filePath, relativePath }) => {
          const s = window.__store!.getState()
          if (!s.activeWorktreeId) {
            throw new Error('缺少测试工作树')
          }
          s.openFile({
            filePath,
            relativePath,
            language: 'typescript',
            mode: 'edit',
            worktreeId: s.activeWorktreeId
          })
        },
        { filePath: join(testRepoPath, path), relativePath: path }
      )
      const editor = page.locator('.monaco-editor:visible .view-lines')
      await expect(editor).toContainText('export const seed')
      const proof = await evidence(page, info)
      const marker = restore ? 'AfterRestore' : 'AfterDownload'
      try {
        const { restart, requests } = await prepareUpdateCard(page, electronApp)
        await proof.check(
          prepare,
          '卡片等待重启，当前文件能继续输入，安装请求为零。',
          editor,
          async () => {
            if (restore) {
              await page
                .getByRole('complementary')
                .getByRole('button', { name: /^(最小化到状态栏|Minimize to status bar)$/ })
                .click()
              await expect(restart).toBeHidden()
              expect(await requests()).toBe(0)
              await page.locator('[data-sidebar-update-pill] button[aria-label]').first().click()
              await page
                .getByRole('dialog', { name: /^(更新|Updates)$/ })
                .getByRole('button', { name: /^(Monica|Orca)$/i })
                .click()
              await expect(restart).toBeVisible()
            }
            await editor.locator('.view-line').first().click()
            await page.keyboard.press('End')
            await page.keyboard.type(` // ${marker}`)
            await expect(editor).toContainText(marker)
            await expect(restart).toBeEnabled()
            expect(await requests()).toBe(0)
            return `文件中能看到刚输入的 ${marker}，更新卡片仍可操作，尚未请求安装。`
          },
          [`M006/${point}`]
        )
        await proof.check(
          action,
          '点击后主进程只收到一次安装请求。',
          restart,
          async () => {
            await restart.click()
            await expect.poll(requests).toBe(1)
            await expect(editor).toContainText(marker)
            expect(await requests()).toBe(1)
            return '从未请求安装变为一次，安装已在测试进程中拦截。'
          },
          [`M006/${point}`]
        )
      } finally {
        await proof.close()
      }
    }
  )
}

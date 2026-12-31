import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ORCA_UPDATER_QUIT_AND_INSTALL_DISCARD_UNSAVED_EVENT } from '../../../../src/shared/updater/updater-renderer-events'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { prepareUpdateCard } from '../../support/update-card'

test.use({ trace: 'off' })

for (const discard of [false, true]) {
  const id = discard ? 'M006-05' : 'M006-04'
  const condition = discard ? 'save/discard' : 'save/retry'
  const failed = '在发起窗口保存失败后检查提示和安装请求'
  const action = discard ? '明确选择放弃未保存的会话状态' : '恢复保存能力并点击重试'
  test(
    `${id} · ${action}`,
    {
      annotation: [
        ...pointNotes('M006', { [condition]: [failed, action] }),
        { type: '环境', description: '本机工作树' },
        { type: '前提', description: '独立测试窗口模拟下载完成，只让本窗口首次保存回执失败。' },
        { type: '场景', description: '手动升级前有会话状态未能保存，由本人选择是否放弃。' },
        {
          type: '范围',
          description:
            '检查卡片、预加载保存回执、放弃事件和安装请求，拦截安装，不证明重启后的会话内容。'
        }
      ]
    },
    async ({ workbenchPage: page, electronApp }, info) => {
      const card = await prepareUpdateCard(page, electronApp)
      const { check, close } = await evidence(page, info)
      const win = await electronApp.browserWindow(page)
      const senderId = await win.evaluate((w) => w.webContents.id)
      const gate = await electronApp.evaluateHandle(({ ipcMain }, sender) => {
        if (!('_invokeHandlers' in ipcMain) || !(ipcMain._invokeHandlers instanceof Map)) {
          throw new Error('无法定位保存回执')
        }
        const handlers: Map<
          string,
          (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => Promise<{ ok: boolean }>
        > = ipcMain._invokeHandlers
        const key = 'app:await-before-unload-checkpoint'
        const original = handlers.get(key)
        if (!original) {
          throw new Error('缺少保存处理函数')
        }
        const results: boolean[] = []
        handlers.set(key, async (event, ...args) => {
          if (event.sender.id !== sender) {
            return original(event, ...args)
          }
          if (!results.length) {
            results.push(false)
            return { ok: false }
          }
          const response = await original(event, ...args)
          results.push(response.ok)
          return response
        })
        return { results, restore: () => handlers.set(key, original) }
      }, senderId)
      try {
        const events = await page.evaluateHandle((name) => {
          const trace = { discard: 0 }
          window.addEventListener(name, () => trace.discard++)
          return trace
        }, ORCA_UPDATER_QUIT_AND_INSTALL_DISCARD_UNSAVED_EVENT)
        const retry = page.getByRole('button', {
          name: /^(重试并重启更新|Retry and Restart to Update)$/i
        })
        const force = page.getByRole('button', {
          name: /^(强制重启升级|Force Restart to Update)$/i
        })
        await card.restart.click()
        await check(
          failed,
          '有保存失败提示和两种选择。尚未放弃，也未发出安装请求。',
          force,
          async () => {
            await expect(
              page.getByText(/会话状态保存失败|Session State Could Not Be Saved/i)
            ).toBeVisible()
            await expect(retry).toBeEnabled()
            await expect(force).toBeEnabled()
            expect(await gate.evaluate((g) => g.results)).toEqual([false])
            expect(await events.evaluate((e) => e.discard)).toBe(0)
            expect(await card.requests()).toBe(0)
            return '首次保存失败，两项操作均可用，安装请求和放弃事件均为零。'
          },
          [`M006/${condition}`]
        )
        await check(
          action,
          discard
            ? '本人放弃触发一次放弃事件，无第二次保存，只发一次安装请求。'
            : '再次保存成功，无放弃事件，只发一次安装请求。',
          page.locator('body'),
          async () => {
            await (discard ? force : retry).click()
            await expect.poll(() => card.requests()).toBe(1)
            expect(await gate.evaluate((g) => g.results)).toEqual(discard ? [false] : [false, true])
            expect(await events.evaluate((e) => e.discard)).toBe(discard ? 1 : 0)
            return discard
              ? '仅出现一次放弃事件和一次安装请求，未再次保存。'
              : '再次保存返回成功，未放弃，收到一次安装请求。'
          },
          [`M006/${condition}`]
        )
      } finally {
        await gate.evaluate((g) => {
          g.restore()
        })
        await gate.dispose()
        await close()
      }
    }
  )
}

import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { handleStatusNotice } from '../../support/status-notice'

const copy = '打开「设置 → 分享链接」，依次复制早会助手和纪要技能的旧链接'
const stop = '停止分享早会助手，确认后再取消分享纪要技能'
const bot = {
  id: 'legacy-bot',
  name: 'weekly',
  displayName: '早会助手',
  createdAt: 1730000000000,
  url: 'https://example.invalid/bot/weekly'
}
const skill = {
  id: 'legacy-skill',
  name: '纪要技能',
  packageId: 'notes',
  createdAt: 1730000000000,
  url: 'https://example.invalid/skill/notes'
}
const keep = {
  ...skill,
  id: 'keep',
  name: '对照技能',
  url: 'https://example.invalid/skill/keep',
  packageId: 'keep'
}

test(
  'M138-02 · 分别复制和撤回助手与技能的旧链接，保留另一条技能链接',
  {
    annotation: [
      ...pointNotes('M138', { 'existing/addresses': copy, 'existing/selection': stop }),
      { type: '环境', description: '本机工作树' },
      { type: '场景', description: '整理以前分享过的助手和技能，不再需要的链接逐个收回。' },
      {
        type: '前提',
        description: '隔离工作台里模拟一条助手、两条技能旧记录，地址都指向无效示例域名。'
      },
      {
        type: '范围',
        description:
          '真实设置页，拦截复制和撤回请求。系统剪贴板、实际账号权限和链接对外是否失效另验。'
      }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    await handleStatusNotice(page)
    // Same main-process boundary as Orca's terminal-pty-write-spy. Route only the four
    // share commands to the fixture, keeping every other runtime call untouched.
    const calls = await electronApp.evaluateHandle(
      ({ ipcMain }, seed) => {
        if (!('_invokeHandlers' in ipcMain) || !(ipcMain._invokeHandlers instanceof Map)) {
          throw new Error('找不到测试应用的主进程调用')
        }
        type Request = { method: string; params?: { shareId?: string } }
        const handlers: Map<string, (ev: unknown, r: Request) => unknown> = ipcMain._invokeHandlers
        const original = handlers.get('runtime:call')
        if (!original) {
          throw new Error('找不到运行时')
        }
        const result: { copied: string[]; stopped: string[] } = { copied: [], stopped: [] }
        const bots = [seed.bot],
          skills = [seed.skill, seed.keep]
        const active = (row: { id: string }) => !result.stopped.includes(row.id)
        const stopShare = (id: unknown, selected: string) => {
          if (id !== selected) {
            throw new Error('撤回了错误的链接')
          }
          result.stopped.push(selected)
          return true
        }
        handlers.set('runtime:call', (ev, r) => {
          if (r.method === 'bots.share.status') {
            return { ok: true, result: { status: 'ok', value: bots.filter(active) } }
          }
          if (r.method === 'bots.share.stop') {
            return {
              ok: true,
              result: { status: 'ok', value: stopShare(r.params?.shareId, seed.bot.id) }
            }
          }
          return original(ev, r)
        })
        for (const channel of [
          'skills:listOwnedShares',
          'skills:revokeShare',
          'clipboard:writeText'
        ]) {
          ipcMain.removeHandler(channel)
        }
        ipcMain.handle('skills:listOwnedShares', () => ({
          status: 'ok',
          value: skills.filter(active)
        }))
        ipcMain.handle('skills:revokeShare', (_e, id: unknown) => ({
          status: 'ok',
          value: stopShare(id, seed.skill.id)
        }))
        ipcMain.handle('clipboard:writeText', (_e, url: string) => {
          result.copied.push(url)
        })
        return result
      },
      { bot, skill, keep }
    )
    const row = (url: string) => page.getByRole('listitem').filter({ hasText: url })
    const copyRow = async (url: string) => {
      await expect(row(url)).toBeVisible()
      await row(url)
        .getByRole('button', { name: /^(复制链接|Copy link)$/i })
        .click()
    }
    const proof = await evidence(page, info)
    const sent = () => calls.evaluate((c) => c.stopped)
    try {
      await proof.check(
        copy,
        '两次复制依次对应助手和所选技能的原地址，尚未撤回任何链接。',
        row(skill.url),
        async () => {
          await page.evaluate(() => window.__store!.getState().openSettingsPage())
          await page
            .locator('[data-settings-sidebar]')
            .getByText(/^(分享链接|Shared links)$/i)
            .click()
          await expect(row(keep.url)).toBeVisible()
          await copyRow(bot.url)
          await expect.poll(() => calls.evaluate((c) => c.copied)).toEqual([bot.url])
          await copyRow(skill.url)
          await expect.poll(() => calls.evaluate((c) => c.copied)).toEqual([bot.url, skill.url])
          expect(await sent()).toEqual([])
          return '助手和技能的地址逐字匹配，另一条技能仍可见。'
        },
        ['M138/existing/addresses']
      )
      await proof.check(
        stop,
        '每次确认只撤回选中项，未选择的技能始终在列表内。',
        row(keep.url),
        async () => {
          await row(bot.url)
            .getByRole('button', { name: /早会助手/ })
            .click()
          const stopName = /^(停止分享|Stop sharing)$/i
          await page.getByRole('menuitem', { name: stopName }).click()
          const confirm = page.getByRole('dialog').getByRole('button', { name: stopName })
          await expect(confirm).toBeVisible()
          expect(await sent()).toEqual([])
          await confirm.click()
          await expect(row(bot.url)).toHaveCount(0)
          await expect(row(skill.url)).toBeVisible()
          await expect(row(keep.url)).toBeVisible()
          await row(skill.url)
            .getByRole('button', { name: /^(取消分享|Unshare)$/i })
            .click()
          const revoke = row(skill.url).getByRole('button', {
            name: /^(确认取消分享|Confirm unshare)$/i
          })
          await expect(revoke).toBeVisible()
          expect(await sent()).toEqual([bot.id])
          await revoke.click()
          await expect(row(skill.url)).toHaveCount(0)
          await expect(row(keep.url)).toBeVisible()
          expect(await sent()).toEqual([bot.id, skill.id])
          return '两次确认各发出一次对应撤回请求，所选链接移除，对照技能保留。'
        },
        ['M138/existing/selection']
      )
    } finally {
      await proof.close()
      await calls.dispose()
    }
  }
)

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import type { Page, TestInfo } from '@playwright/test'
import { BOT_SHARE_PREFIX } from '../../../../src/shared/workbench/share-server'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, evidence } from '../../support/evidence'
import { withLocalBots } from '../../support/local-bots'
import { pointNotes } from '../../support/point-notes'
import { withRestart } from '../../support/restart'
import { roster, routeCopies, rpc, updateLink } from './copy-service'

const id = 'M288632228371721700436724018731'
const scan = '甲在文档助手设置中分享，查看安全检查'
const cancel = '甲取消后再次打开分享'
const publish = '甲确认发布链接'
const review = '乙从新建助手菜单粘贴链接，审核文档助手'
const create = '乙确认创建文档助手'
const rename = '乙给副本改名，甲核对原件'
const update = '甲改名并更新同一链接，乙复查副本'
const stop = '甲撤回链接，乙核对链接和副本'
const original = '文档助手'
const renamed = '乙的文档副本'
const newer = '甲的新版助手'

type Probe = Awaited<ReturnType<typeof routeCopies>>

async function send(page: Page, info: TestInfo, botId: string, probe: Probe) {
  const proof = await evidence(page, info)
  const share = page
    .locator('[data-bot-settings-root]:visible')
    .getByRole('button', { name: /^(分享|Share)$/i })
  const dialog = page.getByRole('dialog', { name: original, exact: true })
  const confirm = dialog.getByRole('button', { name: /^(发布链接|Publish link)$/i })
  const summary = dialog.getByText(/^(未发现问题|Nothing found)$/i)
  const inspect = async () => {
    await share.click()
    await expect(confirm).toBeEnabled({ timeout: 15000 })
    await expect(dialog.getByText(/^(安全检查|Safety check)$/i)).toBeVisible()
    await expect(summary).toBeVisible()
    expect(await probe.evaluate((p) => p.uploads)).toBe(0)
  }
  try {
    await page.evaluate((sectionId) => {
      const state = window.__store!.getState()
      state.openSettingsTarget({ pane: 'bots', repoId: null, sectionId })
      state.openSettingsPage()
    }, botId)
    await proof.check(
      scan,
      '安全检查未发现问题，未上传。',
      dialog,
      async () => {
        await inspect()
        return `检查结果「${await summary.innerText()}」，上传 0 次。`
      },
      [`${id}/publish/scan`]
    )
    await proof.check(
      cancel,
      '重新检查后仍可发布，服务中没有链接。',
      dialog,
      async () => {
        await dialog.getByRole('button', { name: /^(取消|Cancel)$/i }).click()
        await expect(dialog).toBeHidden()
        await inspect()
        expect(await rpc(page, 'bots.share.status', { botId })).toEqual({ status: 'ok', value: [] })
        return '取消并重开后上传 0 次，发布设备的链接清单为空。'
      },
      [`${id}/publish/scan`]
    )
    await proof.check(
      publish,
      '只上传一次，显示刚刚发布的自建链接。',
      dialog,
      async () => {
        expect(await probe.evaluate((p) => p.uploads)).toBe(0)
        await confirm.click()
        await expect(dialog.getByText(/刚刚发布|Published just now/i)).toBeVisible({
          timeout: 20000
        })
        const { uploads, copied } = await probe.evaluate((p) => p)
        expect(uploads).toBe(1)
        expect(copied.startsWith(BOT_SHARE_PREFIX)).toBe(true)
        expect(copied.slice(BOT_SHARE_PREFIX.length)).toMatch(/^bw_[a-f0-9]{32}$/)
        await expect(dialog).toContainText(copied.slice('https://'.length))
        return `确认后上传 ${uploads} 次，显示的链接与复制内容一致。`
      },
      [`${id}/publish/scan`]
    )
    return await probe.evaluate((p) => p.copied)
  } finally {
    await proof.close()
  }
}

async function receive(
  page: Page,
  info: TestInfo,
  link: string,
  probe: Probe,
  owner: Page,
  botId: string,
  profile: string
) {
  const proof = await evidence(page, info)
  const shareId = link.slice(BOT_SHARE_PREFIX.length)
  const dialog = page.getByRole('dialog', { name: original, exact: true })
  const list = page.locator('[data-bot-sidebar-list]')
  const copy = async () => (await roster(page)).filter((b) => b.sharedFrom?.shareId === shareId)
  const source = async () => (await roster(owner)).find((b) => b.id === botId)
  try {
    await proof.check(
      review,
      '审核中显示原件名称，尚未创建。',
      dialog,
      async () => {
        const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
        await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible()
        if (await expand.isVisible()) {
          await expand.click()
        }
        await page.getByRole('button', { name: /新建 bot 或群组|New bot or group/i }).click()
        await page.getByRole('menuitem', { name: /^(新建 bot|New bot)$/i }).hover()
        await page.getByRole('menuitem', { name: /从链接创建|From a link/i }).click()
        const paste = page.getByRole('dialog')
        await paste.getByRole('textbox').fill(link)
        await paste.getByRole('button', { name: /^(继续|Continue)$/i }).click()
        await expect(dialog).toBeVisible()
        expect(await copy()).toEqual([])
        expect(await probe.evaluate((p) => p.creates)).toBe(0)
        return '乙打开文档助手审核，来自该链接的助手为 0 个。'
      },
      [`${id}/receive/copy`]
    )
    await proof.check(
      create,
      '只创建一个同名副本，来源为甲刚发布的版本。',
      list,
      async () => {
        await dialog.getByRole('button', { name: /创建 bot…|Create bot…/i }).click()
        const form = page.getByRole('dialog', { name: /^(新建 bot|New bot)$/i })
        await expect(form.getByRole('textbox', { name: /^(名称|Name)$/i })).toHaveValue(original)
        await form.getByRole('button', { name: /^(创建|Create)$/i }).click()
        await expect(form).toBeHidden()
        await expect.poll(copy).toHaveLength(1)
        const [made] = await copy()
        expect(made.name).toBe(original)
        expect(made.id).not.toBe(botId)
        expect(await probe.evaluate((p) => p.creates)).toBe(1)
        expect(await rpc(page, 'bots.share.review', { shareId })).toMatchObject({
          review: { versionId: made.sharedFrom!.versionId, bot: { name: original } }
        })
        await expect(list.locator(`[data-bot-sidebar-entry="local/${made.id}"]`)).toContainText(
          original
        )
        return `乙仅创建了一个「${made.name}」，两端标识不同，来源版本与链接一致。`
      },
      [`${id}/receive/copy`]
    )
    const [made] = await copy()
    const row = list.locator(`[data-bot-sidebar-entry="local/${made.id}"]`)
    const readSoul = () => readFile(join(profile, 'bots', made.folder, 'SOUL.md'), 'utf8')
    const installed = await readSoul()
    expect(installed.trim()).not.toBe('')
    const unchanged = async () => {
      expect(await readSoul()).toBe(installed)
      expect(await copy()).toEqual([{ ...made, name: renamed }])
      await expect(row).toContainText(renamed)
    }
    await proof.check(
      rename,
      '乙显示新名称，甲原件仍叫文档助手。',
      row,
      async () => {
        await rpc(page, 'bots.update', { botId: made.id, updates: { name: renamed } })
        await unchanged()
        expect(await source()).toMatchObject({ name: original })
        return `乙列表「${renamed}」，甲原件仍为「${original}」。`
      },
      [`${id}/receive/copy`]
    )
    await proof.check(
      update,
      '链接已指向新版，副本保留原来源版本和乙的名称。',
      row,
      async () => {
        await rpc(owner, 'bots.update', { botId, updates: { name: newer } })
        await updateLink(owner, botId, shareId, made.sharedFrom!.versionId)
        expect(await rpc(page, 'bots.share.review', { shareId })).toMatchObject({
          review: { bot: { name: newer } }
        })
        expect(
          await rpc(page, 'bots.share.review', { shareId, versionId: made.sharedFrom!.versionId })
        ).toEqual({ review: null })
        await unchanged()
        return `乙读到新版「${newer}」，旧链接版本已失效，原副本仍为「${renamed}」。`
      },
      [`${id}/manage/retained`]
    )
    await proof.check(
      stop,
      '链接不可读，乙的原副本仍在，甲原件也仍在。',
      row,
      async () => {
        expect(await rpc(owner, 'bots.share.stop', { botId, shareId })).toEqual({
          status: 'ok',
          value: true
        })
        expect(await rpc(page, 'bots.share.review', { shareId })).toEqual({ review: null })
        expect(await source()).toMatchObject({ name: newer })
        await unchanged()
        return '乙已无法取得审核资料，双方助手标识、名称及副本来源版本和说明文件均未变。'
      },
      [`${id}/manage/retained`]
    )
  } finally {
    await proof.close()
  }
}

test.use({ trace: 'off', video: 'off', screenshot: 'off' })
test(
  'M288632228371721700436724018731-04 · 取消分享不上传，确认后创建的助手副本可独立改名，更新或撤回链接不影响副本',
  {
    annotation: [
      ...pointNotes(id, {
        'publish/scan': [scan, cancel, publish],
        'receive/copy': [review, create, rename],
        'manage/retained': [update, stop]
      }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '甲分享文档助手，乙审核后创建并改名，甲再发布新版和撤回。' },
      { type: '前提', description: '两份隔离桌面资料，甲乙各有本机助手，分享只使用回环测试服务。' },
      {
        type: '范围',
        description:
          '真实分享和接收窗口。改名、更新和撤回用桌面运行时。拦截剪贴板并延后首次问候，不验模型、物理双机、线上服务或系统剪贴板。'
      }
    ]
  },
  async ({ workbenchPage: owner, electronApp, registerPostElectronShutdownCleanup }, info) => {
    void registerPostElectronShutdownCleanup
    test.skip(
      process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
      '单独指定本机双进程用例'
    )
    const { startTestServer } = createRequire(__filename)(
      '../../../../services/bw-share/test/helpers.mjs'
    )
    const server = await startTestServer()
    try {
      const sender = await routeCopies(
        electronApp,
        server.base,
        (await server.clientTokens.issue()).token
      )
      await withLocalBots(owner, [original], async ([bot]) => {
        const link = await send(owner, info, bot.id, sender)
        await withRestart(info, async ({ app, page }) => {
          info.setTimeout(240000)
          expect(await app.evaluate(({ app }) => app.getPath('userData'))).not.toBe(
            await electronApp.evaluate(({ app }) => app.getPath('userData'))
          )
          const reader = await routeCopies(
            app,
            server.base,
            (await server.clientTokens.issue()).token
          )
          await withLocalBots(page, ['乙的本机助手'], async () => {
            await receive(
              page,
              info,
              link,
              reader,
              owner,
              bot.id,
              await app.evaluate(({ app }) => app.getPath('userData'))
            )
          })
        })
      })
    } finally {
      await server.close()
    }
  }
)

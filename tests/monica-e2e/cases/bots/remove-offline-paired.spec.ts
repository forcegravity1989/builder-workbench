import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { withLocalBots } from '../../support/local-bots'
import { verifyRuntimeListener } from '../../support/loopback'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { handleStatusNotice } from '../../support/status-notice'

const behavior = 'M471427991179197324879132255954'
const online = '在线右键 Review'
const menu = '断开协作主机，再次右键 Review'
const settings = '打开 Review 设置，查看删除按钮和提示'
const prompt = '按提示从侧栏发起本机移除'
const cancel = '取消移除，核对两位助手'
const failure = '阻止访客保存目标主机名单，确认移除 Review'
const confirm = '恢复写入，重新确认移除 Review'
const restart = '保持断连，重启访客桌面'
const reconnect = '重连原主机，右键恢复的 Review'
const stale = '再次断连，在确认框打开期间恢复连接，再按确认'
const staleOffline = '在确认框打开期间重连再断连，随后按确认'
const remove = /从本机移除|Remove from this computer/i

function verifyHome(profile: string, id: string) {
  const root = path.join(profile, 'bots')
  const folder = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(root, entry.name))
    .find((dir) => JSON.parse(readFileSync(path.join(dir, 'bot.json'), 'utf8')).id === id)
  if (!folder) {
    throw new Error('主机未找到测试助手')
  }
  const read = () =>
    ['bot.json', 'SOUL.md'].map((file) => readFileSync(path.join(folder, file), 'utf8'))
  const original = read()
  expect(original[1]).toBeTruthy()
  return () => expect(read()).toEqual(original)
}

test.use({ trace: 'off' })
test(
  `${behavior}-01 · 断连时从本机移除助手，重连恢复，过期确认不生效`,
  {
    annotation: [
      ...pointNotes(behavior, {
        'remove/online': online,
        'remove/menu': menu,
        'remove/settings': settings,
        'remove/cancel': [prompt, cancel],
        'remove/failure': failure,
        'remove/confirm': confirm,
        'remove/restart': restart,
        'remove/reconnect': reconnect,
        'remove/stale': [stale, staleOffline]
      }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '访客在侧栏清理断连主机上的一位助手，保持断连重启后再重连。' },
      {
        type: '前提',
        description: 'Windows 回环配对，协作主机有 Review 和 Writer，访客具有完全访问权限。'
      },
      {
        type: '范围',
        description:
          '核对访客列表、持久缓存及主机文件。仅普通远端助手，不含共享助手、物理双机和真正删除。'
      }
    ]
  },
  async ({ pair }, info) => {
    const { host, guest } = pair
    let page = guest.page
    await handleStatusNotice(page)
    await withLocalBots(host.page, ['Review', 'Writer'], async ([one, two]) => {
      const intact = verifyHome(host.userDataDir, one.id)
      const pairing = await fullDesktopPair(pair, '协作主机')
      let proof = await evidence(page, info)
      try {
        const id = await pairing.connect(false)
        const key = `runtime:${encodeURIComponent(id)}`
        const row = (bot: string) => page.locator(`[data-bot-sidebar-entry="${key}/${bot}"]`)
        const list = () => page.locator('[data-bot-sidebar-list]')
        const expand = async () => {
          const button = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
          await expect(button.or(list()).filter({ visible: true }).first()).toBeVisible()
          if (await button.isVisible()) {
            await button.click()
          }
        }
        const verify = async (both: boolean) => {
          await expect(row(two.id)).toBeVisible({ timeout: 30000 })
          await (both
            ? expect(row(one.id)).toBeVisible({ timeout: 30000 })
            : expect(row(one.id)).toHaveCount(0))
          await expect
            .poll(() =>
              page.evaluate((key) => {
                const saved = localStorage.getItem(`orca.bots.pairedHostList.v2:${key}`)
                return (
                  saved &&
                  JSON.parse(saved)
                    .bots.map((bot: { id: string }) => bot.id)
                    .sort()
                )
              }, key)
            )
            .toEqual(both ? [one.id, two.id].sort() : [two.id])
          intact()
        }
        const open = async () =>
          page.evaluate(() => {
            const state = window.__store!.getState()
            state.openSettingsTarget({ pane: 'servers', repoId: null })
            state.openSettingsPage()
          })
        const close = async () =>
          page.evaluate(() => window.__store!.getState().closeSettingsPage())
        const server = () => page.locator(`[data-settings-section="${id}"]`)
        const disconnect = async () => {
          await open()
          await server()
            .getByRole('button', { name: /更多操作|More actions for/ })
            .click()
          await page.getByRole('menuitem', { name: /^(断开连接|Disconnect)$/ }).click()
          await expect(server().getByText(/^(已断开连接|Disconnected)$/)).toBeVisible()
          await close()
        }
        const local = () => page.getByRole('menuitem', { name: remove })
        const deletion = () => page.getByRole('menuitem', { name: /删除|Delete bot/i })
        const rightClick = () => row(one.id).click({ button: 'right' })
        const dialog = () =>
          page.locator('[role="dialog"],[role="alertdialog"]').filter({ hasText: 'Review' })
        const ask = async () => {
          await rightClick()
          await local().click()
          await expect(dialog()).toContainText('协作主机')
          await expect(dialog()).toContainText(/文件.*保留|files will stay/i)
          await expect(dialog()).toContainText(/重新连接.*再次显示|reappear.*reconnect/i)
        }
        const accept = () => dialog().getByRole('button', { name: remove }).click()
        const checkOnline = async () => {
          await verify(true)
          await rightClick()
          await expect(deletion()).toBeEnabled()
          await expect(local()).toHaveCount(0)
          return '两位助手均在，Review 只有正常删除入口，主机文件未变。'
        }
        const ids = (condition: string) => [`${behavior}/remove/${condition}`]
        await expand()
        await proof.check(online, '删除可用，无本机移除。', deletion(), checkOnline, ids('online'))
        await page.keyboard.press('Escape')
        await proof.check(
          menu,
          '本机移除可用，无远端删除。',
          local(),
          async () => {
            await disconnect()
            await rightClick()
            await expect(local()).toBeEnabled()
            await expect(deletion()).toHaveCount(0)
            return '右键菜单提供从本机移除，未提供删除。'
          },
          ids('menu')
        )
        const hint = page.getByText(
          /右键.*侧栏.*从本机移除|Right-click.*sidebar.*Remove from this computer/i
        )
        await proof.check(
          settings,
          '删除禁用，提示右键侧栏移除。',
          hint,
          async () => {
            await page.getByRole('menuitem', { name: /设置|Bot settings/i }).click()
            const button = page
              .getByRole('button', { name: /删除 Bot|Delete bot|删除助手/i })
              .last()
            await expect(button).toBeDisabled()
            await hint.scrollIntoViewIfNeeded()
            await expect(hint).toBeVisible()
            return await hint.innerText()
          },
          ids('settings')
        )
        await proof.check(
          prompt,
          '确认框点名助手和主机，说明保留文件及重连恢复。',
          dialog(),
          async () => {
            await ask()
            return await dialog().innerText()
          },
          ids('cancel')
        )
        await proof.check(
          cancel,
          '两位助手和主机文件均保留。',
          list(),
          async () => {
            await dialog()
              .getByRole('button', { name: /取消|Cancel/i })
              .click()
            await expect(dialog()).toBeHidden()
            await verify(true)
            return '两行和本机缓存均保留，主机文件未变。'
          },
          ids('cancel')
        )
        const unsaved = page.getByText(
          /无法保存本机.*未移除.*重试|Could not save the bot list.*Nothing was removed.*try again/i
        )
        await proof.check(
          failure,
          '提示保存失败并可重试，两行和缓存均不变。',
          unsaved,
          async () => {
            await ask()
            // Fail only the guest's paired list write. Restore the real storage before retrying.
            const restore = await page.evaluateHandle((key) => {
              const original = Storage.prototype.setItem
              Storage.prototype.setItem = function (name, value) {
                if (this === localStorage && name === `orca.bots.pairedHostList.v2:${key}`) {
                  throw new DOMException('Storage full', 'QuotaExceededError')
                }
                original.call(this, name, value)
              }
              return () => {
                Storage.prototype.setItem = original
              }
            }, key)
            try {
              await accept()
              await expect(unsaved).toBeVisible()
              await verify(true)
              return '已提示保存失败及重试，列表和缓存仍有两项，主机文件未变。'
            } finally {
              await restore.evaluate((reset) => reset())
              await restore.dispose()
            }
          },
          ids('failure')
        )
        await proof.check(
          confirm,
          '仅从访客移除 Review。',
          list(),
          async () => {
            await ask()
            await accept()
            await verify(false)
            return '访客列表及缓存只剩 Writer，主机上的 Review 配置与 SOUL.md 未变。'
          },
          ids('confirm')
        )
        await proof.close()
        page = await guest.restart()
        proof = await evidence(page, info)
        await verifyRuntimeListener(guest.userDataDir, guest.pid)
        await handleStatusNotice(page)
        await proof.check(
          restart,
          '仍断连且仅显示 Writer。',
          list(),
          async () => {
            await expand()
            await verify(false)
            expect(
              await page.evaluate(
                async (id) =>
                  (await window.api.runtimeEnvironments.list()).find((entry) => entry.id === id)
                    ?.reconnectOnLaunch,
                id
              )
            ).toBe(false)
            return '原配对保持手动断连，访客列表与缓存只有 Writer，主机文件未变。'
          },
          ids('restart')
        )
        await proof.check(
          reconnect,
          '原助手恢复且删除可用。',
          deletion(),
          async () => {
            await open()
            await server()
              .getByRole('button', { name: /^(连接|Connect|重试|Retry)$/ })
              .click()
            await expect(server().getByText(/^(已连接|Connected)$/)).toBeVisible({ timeout: 30000 })
            await close()
            return checkOnline()
          },
          ids('reconnect')
        )
        await page.keyboard.press('Escape')
        for (const action of [stale, staleOffline]) {
          const notice = page.getByText(/未移除|Nothing was removed/i)
          await proof.check(
            action,
            '旧确认失效，提示未移除。',
            list(),
            async () => {
              await expect(notice).toBeHidden()
              await disconnect()
              await ask()
              // The modal blocks settings. Restore the actual transport independently of the dialog.
              await page.evaluate(async (selector) => {
                await window.api.runtimeEnvironments.connect({ selector })
              }, id)
              const snapshot = () =>
                page.evaluate((id) => {
                  const status = window
                    .__store!.getState()
                    .runtimeStatusByEnvironmentId.get(id)?.snapshot
                  return { transport: status?.transport, verification: status?.verification }
                }, id)
              await expect
                .poll(snapshot)
                .toMatchObject({ transport: 'ready', verification: 'verified' })
              if (action === staleOffline) {
                await page.evaluate(async (selector) => {
                  await window.api.runtimeEnvironments.disconnect({ selector })
                }, id)
                await expect.poll(snapshot).toMatchObject({ transport: 'disconnected' })
              }
              await accept()
              await expect(notice).toBeVisible()
              await verify(true)
              return '提示未移除，两位助手及主机文件均保留。'
            },
            ids('stale')
          )
        }
      } finally {
        await proof.close()
        await pairing.revoke()
      }
    })
  }
)

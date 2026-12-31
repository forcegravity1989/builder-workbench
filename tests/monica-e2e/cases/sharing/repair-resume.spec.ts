import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { verifyRuntimeListener } from '../../support/loopback'
import { grants } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { handleStatusNotice } from '../../support/status-notice'

const disconnect = '在远程服务器中断开测试主机'
const repair = '用同一主机新发的链接替换原配对'
const restart = '重启访客，等主机确认新授权在线后再查看远程服务器'
const ids = ['M085/resume/repair']

async function openServers(page: Page) {
  await handleStatusNotice(page)
  await page.evaluate(() => {
    const state = window.__store!.getState()
    state.openSettingsTarget({ pane: 'servers', repoId: null })
    state.openSettingsPage()
  })
}

test.use({ trace: 'off' })
test(
  'M085-05 · 手动断开后用同一主机的新链接重新配对，重启自动连回新授权',
  {
    annotation: [
      ...pointNotes('M085', { 'resume/repair': [disconnect, repair, restart] }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '访客已选择断开，持有人提供同一台主机的新链接。' },
      {
        type: '前提',
        description: 'Windows 两份空白配置，主机只监听回环，重启访客时主机保持运行。'
      },
      {
        type: '范围',
        description:
          '从应用配对接口提交允许回环的隧道链接，核对原行、断开偏好和两端实际连接。未验配对弹窗、真实隧道或跨机网络。'
      }
    ]
  },
  async ({ pair: { host, guest } }, info) => {
    const page = guest.page
    const issued: string[] = []
    const issue = async () => {
      const offer = await host.page.evaluate(async () => {
        const result = await window.api.mobile.getRuntimePairingUrl({
          address: '127.0.0.1',
          reach: 'this-computer',
          name: '重配测试访客',
          rotate: true
        })
        if (!result.available || new URL(result.endpoint).hostname !== '127.0.0.1') {
          throw new Error('未取得回环地址')
        }
        return {
          code: result.pairingUrl,
          device: result.deviceId,
          port: Number(new URL(result.endpoint).port)
        }
      })
      issued.push(offer.device)
      await verifyRuntimeListener(host.userDataDir, host.pid, offer.port)
      return offer
    }
    const failures: unknown[] = []
    expect(await grants(host.page)).toHaveLength(0)
    try {
      const old = await issue()
      const id = await page.evaluate(async (pairingCode) => {
        const api = window.api.runtimeEnvironments
        if ((await api.list()).length) {
          throw new Error('访客已有配对')
        }
        const saved = await api.verifyAndAddFromPairingCode({
          name: '重配测试主机',
          pairingCode,
          allowLoopback: true
        })
        if (!saved.ok) {
          throw new Error(saved.kind)
        }
        const state = window.__store!.getState()
        state.setRuntimeEnvironments(await api.list())
        await state.refreshRuntimeEnvironmentStatus(saved.environment.id)
        return saved.environment.id
      }, old.code)
      const row = () => guest.page.locator(`[data-settings-section="${id}"]`)
      const record = (held: boolean) =>
        expect
          .poll(() =>
            guest.page.evaluate(async () =>
              (await window.api.runtimeEnvironments.list()).map((r) => ({
                id: r.id,
                held: r.reconnectOnLaunch === false
              }))
            )
          )
          .toEqual([{ id, held }])
      const connected = async (device: string) => {
        await expect
          .poll(
            () =>
              guest.page.evaluate(async () =>
                (await window.api.runtimeEnvironments.getStatusSnapshots())
                  .filter((s) => s.transport === 'ready' && s.verification === 'verified')
                  .map((s) => [s.environmentId, s.status?.pairedDeviceId])
              ),
            { timeout: 40000 }
          )
          .toEqual([[id, device]])
        await expect
          .poll(async () =>
            (await grants(host.page)).filter((g) => g.connected).map((g) => g.deviceId)
          )
          .toEqual([device])
        await record(false)
      }
      const visible = () =>
        expect(row().getByText(/^(已连接|Connected)$/)).toBeVisible({ timeout: 30000 })
      await openServers(page)
      await connected(old.device)
      await visible()
      const before = await evidence(page, info)
      let nextDevice = ''
      try {
        await before.check(
          disconnect,
          '原行已断开，主机确认原授权离线，访客已保存断开选择。',
          row(),
          async () => {
            await row()
              .getByRole('button', { name: /更多操作|More actions for/ })
              .click()
            await page.getByRole('menuitem', { name: /^(断开连接|Disconnect)$/ }).click()
            await expect(row().getByText(/^(已断开连接|Disconnected)$/)).toBeVisible()
            await record(true)
            await expect
              .poll(
                async () =>
                  (await grants(host.page)).find((g) => g.deviceId === old.device)?.connected
              )
              .toBe(false)
            return '主机原授权已离线，访客原行已断开且保存为不自动连接。'
          },
          ids
        )
        await before.check(
          repair,
          '原行恢复连接，只保留一个主机记录，新授权在线且断开偏好已解除。',
          row(),
          async () => {
            const fresh = await issue()
            expect(fresh.port).toBe(old.port)
            expect(fresh.device === old.device).toBe(false)
            nextDevice = fresh.device
            await record(true)
            const repaired = await page.evaluate(
              async ({ selector, pairingCode }) => {
                const result = await window.api.runtimeEnvironments.repairFromPairingCode({
                  selector,
                  pairingCode
                })
                return result.ok ? result.environment.id : result.kind
              },
              { selector: id, pairingCode: fresh.code }
            )
            expect(repaired).toBe(id)
            await connected(nextDevice)
            await visible()
            return '主机记录仍为原来的一条，两端均确认新授权在线，原断开选择已解除。'
          },
          ids
        )
      } finally {
        await before.close()
      }
      const pid = guest.pid
      await guest.restart(async () => {
        await expect
          .poll(
            async () => (await grants(host.page)).find((g) => g.deviceId === nextDevice)?.connected
          )
          .toBe(false)
      })
      expect(guest.pid).not.toBe(pid)
      await verifyRuntimeListener(guest.userDataDir, guest.pid)
      const after = await evidence(guest.page, info)
      try {
        await after.check(
          restart,
          '打开设置前两端已自动连回同一新授权，远程服务器仍只有原记录。',
          row(),
          async () => {
            await connected(nextDevice)
            await openServers(guest.page)
            await visible()
            return '访客退出时新授权离线，新进程未点连接就已恢复同一授权，原行显示已连接。'
          },
          ids
        )
      } finally {
        await after.close()
      }
    } catch (error) {
      failures.push(error)
    } finally {
      for (const deviceId of issued) {
        try {
          if ((await grants(host.page)).some((g) => g.deviceId === deviceId)) {
            await host.page.evaluate(
              (deviceId) => window.api.mobile.revokeRuntimeAccess({ deviceId }),
              deviceId
            )
          }
        } catch (error) {
          failures.push(error)
        }
      }
      await expect
        .poll(async () => (await grants(host.page)).length)
        .toBe(0)
        .catch((error: unknown) => failures.push(error))
    }
    if (failures.length) {
      throw new AggregateError(failures, '重新配对或回收失败，首项为原始错误')
    }
  }
)

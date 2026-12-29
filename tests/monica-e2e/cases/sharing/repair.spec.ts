import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { launchHeadlessPairedRuntimeHost } from '../../../e2e/app-fixtures/headless-paired-runtime-host'
import { test } from '../../support/read-only-pair'
import { verifyRuntimeListener } from '../../support/loopback'
import { pointNotes } from '../../support/point-notes'
import { evidence } from '../../support/evidence'
import { handleStatusNotice } from '../../support/status-notice'

test.use({ trace: 'off' })
for (const foreign of [false, true]) {
  const action = foreign ? '拿乙机的有效地址重新配对甲机' : '甲机退出后用甲机的新地址重新配对'
  const again = '回到远程服务器，核对原配对和连接'
  const key = foreign ? 'repair/other' : 'repair/offline'
  const ids = [`M085/${key}`]
  test(
    foreign
      ? 'M085-04 · 重新配对时错用另一台电脑的地址，仍能连回原主机'
      : 'M085-03 · 主机离线时重新配对失败，恢复后原地址仍可用',
    {
      annotation: [
        ...pointNotes('M085', { [key]: [action, again] }),
        { type: '场景', description: '尝试更换甲机的配对地址，核对失败后原连接是否保留。' },
        { type: '环境', description: foreign ? '本机三进程' : '本机双进程' },
        {
          type: '前提',
          description: foreign
            ? '甲、乙分别使用独立回环服务，访客只连过甲。'
            : '甲机发出另一条本机链接，再退出并复用原端口。'
        },
        {
          type: '范围',
          description:
            '使用允许回环的隧道配对分支，不连接真实 SSH。从应用配对接口提交，检查拒绝原因、原服务器行和宿主原授权，不验剪贴板、物理网络或弹窗。'
        }
      ]
    },
    async ({ pair: { host }, workbenchPage: page }, info) => {
      info.setTimeout(300000)
      await handleStatusNotice(page)
      const issue = async () => {
        const link = await host.page.evaluate(async () => {
          const reply = await window.api.mobile.getRuntimePairingUrl({
            name: '原主机测试',
            address: '127.0.0.1',
            reach: 'this-computer',
            rotate: true
          })
          if (!reply.available || new URL(reply.endpoint).hostname !== '127.0.0.1') {
            throw new Error('没有生成本机地址')
          }
          return {
            code: reply.pairingUrl,
            device: reply.deviceId,
            port: Number(new URL(reply.endpoint).port)
          }
        })
        await verifyRuntimeListener(host.userDataDir, host.pid, link.port)
        return link
      }
      const original = await issue()
      const id = await page.evaluate(async (pairingCode) => {
        const api = window.api.runtimeEnvironments
        if ((await api.list()).length) {
          throw new Error('访客不是空白配置')
        }
        const linked = await api.verifyAndAddFromPairingCode({
          name: '验证主机甲',
          pairingCode,
          allowLoopback: true
        })
        if (!linked.ok) {
          throw new Error(linked.kind)
        }
        const state = window.__store!.getState()
        state.setRuntimeEnvironments(await api.list())
        if (!(await state.refreshRuntimeEnvironmentStatus(linked.environment.id))) {
          throw new Error('未连到甲')
        }
        state.openSettingsTarget({ pane: 'servers', repoId: null })
        state.openSettingsPage()
        return linked.environment.id
      }, original.code)
      const row = page.locator(`[data-settings-section="${id}"]`)
      const connected = async () => {
        await expect(row.getByText(/^(已连接|Connected)$/)).toBeVisible({ timeout: 90000 })
        await expect
          .poll(() =>
            host.page.evaluate(
              async (device) =>
                (await window.api.mobile.listRuntimeAccessGrants()).grants.some(
                  (g) => g.deviceId === device && g.connected
                ),
              original.device
            )
          )
          .toBe(true)
        await expect
          .poll(() =>
            page.evaluate(
              async ({ id, device }) =>
                (await window.api.runtimeEnvironments.getStatusSnapshots()).some(
                  (s) =>
                    s.environmentId === id &&
                    s.verification === 'verified' &&
                    s.transport === 'ready' &&
                    s.status?.pairedDeviceId === device
                ),
              { id, device: original.device }
            )
          )
          .toBe(true)
      }
      await connected()
      const records = () =>
        page.evaluate(async () =>
          (await window.api.runtimeEnvironments.list()).map((e) => ({
            id: e.id,
            name: e.name,
            endpoints: e.endpoints.map((i) => i.endpoint),
            dependency: e.connectionDependency
          }))
        )
      const saved = await records()
      expect(saved).toHaveLength(1)
      expect(saved[0].dependency).toBe('ssh-tunnel')
      const proof = await evidence(page, info)
      async function reject(code: string) {
        await proof.check(
          action,
          foreign ? '拒绝来自乙机的地址，保留甲机记录。' : '明确报告主机不可达，保留甲机记录。',
          row,
          async () => {
            const kind = await page.evaluate(
              async ({ selector, pairingCode }) => {
                const result = await window.api.runtimeEnvironments.repairFromPairingCode({
                  selector,
                  pairingCode
                })
                return result.ok ? 'unexpected-success' : result.kind
              },
              { selector: id, pairingCode: code }
            )
            expect(kind).toBe(foreign ? 'different-server' : 'host-unreachable')
            expect(await records()).toEqual(saved)
            return foreign ? '核对出不同主机，未替换甲机。' : '确认主机不可达，未替换甲机。'
          },
          ids
        )
      }
      const failures: unknown[] = []
      const attempt = async (code: string) => {
        try {
          await reject(code)
        } catch (e) {
          failures.push(e)
        }
      }
      try {
        if (foreign) {
          const other = await launchHeadlessPairedRuntimeHost({
            pinnedServePort: true,
            loopbackOnly: true
          })
          try {
            await verifyRuntimeListener(
              other.userDataDir,
              await other.app.evaluate(() => process.pid),
              other.pinnedPort
            )
            expect(other.pinnedPort).not.toBe(original.port)
            await attempt(other.offer.pairingUrl)
          } finally {
            await other.dispose()
          }
          await host.restart()
        } else {
          const fresh = await issue()
          expect(fresh.device === original.device).toBe(false)
          expect(fresh.port).toBe(original.port)
          await host.restart(() => attempt(fresh.code))
        }
        await verifyRuntimeListener(host.userDataDir, host.pid, original.port)
        await proof.check(
          again,
          '只有原来的甲机，连接使用的是最初那条授权。',
          row,
          async () => {
            await connected()
            expect(await records()).toEqual(saved)
            return '访客与甲机都确认最初的授权已连接，服务器名称、地址及数量未变。'
          },
          ids
        )
        if (failures.length) {
          throw new AggregateError(failures, '新地址未按预期被拒绝')
        }
      } finally {
        await proof.close()
      }
    }
  )
}

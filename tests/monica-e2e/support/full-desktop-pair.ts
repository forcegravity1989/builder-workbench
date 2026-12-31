import { selectPairedRuntimeEnvironment } from '../../e2e/app-fixtures/paired-client-runtime-environment'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { verifyRuntimeListener } from './loopback'
import type { Pair } from './read-only-pair'

export const fullDesktopPair = (pair: Pair, name: string) => desktopPair(pair, name, 'full')

export async function desktopPair({ host, guest }: Pair, name: string, mode: 'full' | 'team-read') {
  const link = await host.page.evaluate(async (accessMode) => {
    const api = window.api.mobile
    if ((await api.listRuntimeAccessGrants()).grants.length) {
      throw new Error('需要空白授权列表')
    }
    const offer = await api.getRuntimePairingUrl({
      address: '127.0.0.1',
      reach: 'this-computer',
      accessMode,
      name: '本机测试访客',
      rotate: true
    })
    if (!offer.available || new URL(offer.endpoint).hostname !== '127.0.0.1') {
      throw new Error('未取得本机配对链接')
    }
    return {
      code: offer.pairingUrl,
      device: offer.deviceId,
      port: Number(new URL(offer.endpoint).port)
    }
  }, mode)
  const connect = async (reusedProfile: boolean) => {
    await verifyRuntimeListener(host.userDataDir, host.pid, link.port)
    await verifyRuntimeListener(guest.userDataDir, guest.pid)
    const environment = await selectPairedRuntimeEnvironment(guest.page, {
      name,
      pairingUrl: reusedProfile ? '' : link.code,
      reusedProfile
    }).catch(() => {
      throw new Error('访客未能连接本机测试主机')
    })
    await expect
      .poll(
        () =>
          guest.page.evaluate(
            async ({ environment, device, mode }) => {
              const status = (await window.api.runtimeEnvironments.getStatusSnapshots()).find(
                (s) => s.environmentId === environment
              )
              return (
                status?.transport === 'ready' &&
                status.verification === 'verified' &&
                status.status?.pairedDeviceId === device &&
                status.status.accessMode === mode
              )
            },
            { environment, device: link.device, mode }
          ),
        { timeout: 30000 }
      )
      .toBe(true)

    return environment
  }
  const revoke = async () => {
    await host.page.evaluate(
      (deviceId) => window.api.mobile.revokeRuntimeAccess({ deviceId }),
      link.device
    )
    await expect
      .poll(() =>
        host.page.evaluate(
          async () => (await window.api.mobile.listRuntimeAccessGrants()).grants.length
        )
      )
      .toBe(0)
  }
  return { connect, revoke }
}

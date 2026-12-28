import type { OrcaRuntimeService } from '../../../orca-runtime'
import { getPairedServerAsk } from '../../db/federation/paired-server-asks-store'

export function remindOwner(
  runtime: OrcaRuntimeService,
  botId: string,
  id: string,
  action: 'task' | 'files'
): void {
  void (async () => {
    const { welinkGatewayService } =
      await import('../../../../bots/welink-gateway/welink-gateway-lifecycle')
    const gateway = welinkGatewayService()
    if (!gateway || gateway.statusFor(botId).state !== 'open') return
    const { resolveWelinkRoute } = await import('../../../../workbench/reporting/report-submission')
    const { queryCurrentMemberId } =
      await import('../../../../workbench/team-collaboration/team-membership-client')
    const owner = await queryCurrentMemberId(await resolveWelinkRoute(), true)
    if (!owner || gateway !== welinkGatewayService()) return
    const db = runtime.getOrchestrationDb()
    const row = getPairedServerAsk(db, id)
    if (row?.state !== 'card') return
    const { incomingDevice } = await import('./incoming-computer')
    const device = incomingDevice(row.environment_id)
    const name = device
      ? runtime.readPairedDeviceName(device)
      : (await runtime.resolveOrchestrationWorkerServer(row.environment_id)).name
    if (!name || getPairedServerAsk(db, id)?.state !== 'card') return
    await gateway.notifyOwner?.(
      botId,
      owner,
      '请在 Monica 桌面确认是否' +
        (action === 'task'
          ? '接受来自「' + name + '」的 Bot 任务。'
          : '向「' + name + '」发送文件。')
    )
  })().catch(() => undefined)
}

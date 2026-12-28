import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { z } from 'zod'
import { runtimeCompatibility } from '../../shared/execution-host/runtime-execution-host-health'
import { getPreferredPairedRuntimeConnection } from '../../shared/remote-runtime/host-catalog/runtime-environments'
import { resolveEnvironment } from '../../shared/remote-runtime/host-store/runtime-environment-store'
import { ELECTRON_REMOTE_RUNTIME_CLIENT_CAPABILITIES } from '../../shared/remote-runtime/protocol/electron-remote-runtime-client-capabilities'
import { sendRemoteRuntimeRequestOnSocket } from '../../shared/remote-runtime/requests/remote-runtime-request-socket'
import { ReviewRequestSchema } from '../../shared/workbench/pr-review-request'
import { PrototypeReviewRequestSchema } from '../../shared/workbench/prototype-review-request'
import { canSendDirectReview } from '../../shared/workbench/review-delivery'

const deliverySchema = lazyZodSchema(() =>
  z.strictObject({
    environmentId: z.string().min(1),
    pairingRevision: z.number().int().nonnegative(),
    request: z.union([
      ReviewRequestSchema.strict(),
      PrototypeReviewRequestSchema.extend({ purpose: z.literal('invite') }).strict()
    ])
  })
)

export async function sendDirectReview(
  userDataPath: string,
  input: unknown
): Promise<{ accepted: boolean; error?: string }> {
  const { environmentId, pairingRevision, request } = deliverySchema.parse(input)
  let error = '未能联系到对方 Monica，请稍后重试'
  async function readTarget() {
    const target = await resolveEnvironment(userDataPath, environmentId).catch(() => null)
    if (
      !target ||
      target.id !== environmentId ||
      (target.pairingRevision ?? target.createdAt) !== pairingRevision ||
      !canSendDirectReview(target)
    ) {
      error = '主机已变更或不可用，请重新选择'
      throw new Error(error)
    }
    return target
  }

  try {
    // Use one authenticated socket for the status check and receipt. Never start
    // shared control or change the user's reconnect preference for a notification.
    const connection = getPreferredPairedRuntimeConnection(await readTarget())
    let runtimeId: string | undefined
    const response = await sendRemoteRuntimeRequestOnSocket<{ accepted: boolean }>(
      connection,
      'event' in request ? 'workbench.prototypeReview.receive' : 'workbench.review.receive',
      request,
      15_000,
      undefined,
      (status) => {
        if (
          !status.ok ||
          !status.result.runtimeId ||
          status.result.runtimeId !== status._meta.runtimeId
        ) {
          error = '无法确认收件主机身份，请刷新主机后重试'
          throw new Error(error)
        }
        if (runtimeCompatibility(status.result)?.kind === 'blocked') {
          error = '双方 Monica 版本不兼容，请更新后重试'
          throw new Error(error)
        }
        runtimeId = status.result.runtimeId
      },
      undefined,
      ELECTRON_REMOTE_RUNTIME_CLIENT_CAPABILITIES,
      undefined,
      undefined,
      undefined,
      async () => {
        // A team refresh may have removed or replaced this pairing during the handshake.
        await readTarget()
        return () => true
      }
    )
    if (
      response.ok &&
      runtimeId &&
      response._meta.runtimeId === runtimeId &&
      response.result?.accepted === true
    ) {
      return { accepted: true }
    }
    return { accepted: false, error: '主机未确认保存通知，请稍后重试' }
  } catch {
    return { accepted: false, error }
  }
}

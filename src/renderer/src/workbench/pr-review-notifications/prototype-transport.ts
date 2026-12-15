import { deliverReviewRequest } from './transport'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { getRuntimeEnvironmentStatus } from '@/runtime/rpc/compatibility/runtime-compatibility-probe'
import type {
  ReviewPeerTarget,
  ReviewPeerDelivery
} from '../../../../shared/workbench/pr-review-request'
import type {
  PrototypeReviewIncomingRequest,
  PrototypeReviewRequest
} from '../../../../shared/workbench/prototype-review-request'

export const readPrototypeReviewInbox = () =>
  callRuntimeRpc<PrototypeReviewIncomingRequest[]>(
    { kind: 'local' },
    'workbench.prototypeReview.inbox'
  )

export const dismissPrototypeReviewInbox = (eventId: string, seenReceivedAt: string) =>
  callRuntimeRpc<{ dismissed: boolean }>({ kind: 'local' }, 'workbench.prototypeReview.dismiss', {
    eventId,
    seenReceivedAt
  })

export const readPrototypeReviewSender = () =>
  callRuntimeRpc<{ sender: string }>({ kind: 'local' }, 'workbench.prototypeReview.identity')

export type PrototypeReviewSendResult = {
  sentAt: string
  results: ReviewPeerDelivery[]
}

async function resolveSourceRuntimeId(sourceEnvironmentId: string): Promise<string | undefined> {
  if (sourceEnvironmentId === 'local') {
    const status = await callRuntimeRpc<{ runtimeId?: string }>({ kind: 'local' }, 'status.get')
    return status.runtimeId
  }
  try {
    return (await getRuntimeEnvironmentStatus(sourceEnvironmentId)).runtimeId
  } catch {
    return undefined
  }
}

export async function enrichPrototypeReviewPage(
  page: PrototypeReviewRequest['page']
): Promise<PrototypeReviewRequest['page']> {
  if (page.sourceRuntimeId) {
    return page
  }
  const sourceRuntimeId = await resolveSourceRuntimeId(page.sourceEnvironmentId)
  return sourceRuntimeId ? { ...page, sourceRuntimeId } : page
}

export function deliverPrototypeReviewRequest(
  request: PrototypeReviewRequest,
  targets: ReviewPeerTarget[]
): Promise<PrototypeReviewSendResult> {
  return deliverReviewRequest(request, targets)
}

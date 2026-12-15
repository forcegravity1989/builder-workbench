import {
  canSendDirectReview,
  type DirectReviewDelivery
} from '../../../../shared/workbench/review-delivery'
import type { RuntimeHostStatusSnapshot } from '../../../../shared/remote-runtime/host-status/runtime-host-status'
import { trackUsageAction } from '@/workbench/track-usage-action'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  ReviewIncomingRequest,
  ReviewPeerTarget,
  ReviewRepoIdentity,
  ReviewSendResult
} from '../../../../shared/workbench/pr-review-request'

export const readReviewInbox = () =>
  callRuntimeRpc<ReviewIncomingRequest[]>({ kind: 'local' }, 'workbench.review.inbox')

export const dismissReviewInbox = (
  repo: ReviewRepoIdentity,
  prNumber: number,
  seenReceivedAt: string
) =>
  callRuntimeRpc<{ dismissed: boolean }>({ kind: 'local' }, 'workbench.review.dismiss', {
    repo,
    prNumber,
    seenReceivedAt
  })

export const readReviewSender = () =>
  callRuntimeRpc<{ sender: string }>({ kind: 'local' }, 'workbench.review.identity')

function currentSnapshot(snapshots: RuntimeHostStatusSnapshot[], target: ReviewPeerTarget) {
  return snapshots.find(
    (item) =>
      item.environmentId === target.environmentId && item.pairingRevision === target.pairingRevision
  )
}

function readyRuntimeId(snapshot?: RuntimeHostStatusSnapshot) {
  return snapshot &&
    !snapshot.retired &&
    snapshot.verification === 'verified' &&
    snapshot.transport === 'ready'
    ? snapshot.status?.runtimeId
    : undefined
}

export async function listReviewTargets(connectedOnly = false): Promise<ReviewPeerTarget[]> {
  const [environments, snapshots] = await Promise.all([
    window.api.runtimeEnvironments.list(),
    window.api.runtimeEnvironments.getStatusSnapshots()
  ])
  const targets: ReviewPeerTarget[] = []
  for (const environment of environments) {
    const target = {
      environmentId: environment.id,
      name: environment.name,
      pairingRevision: environment.pairingRevision ?? environment.createdAt
    }
    const snapshot = currentSnapshot(snapshots, target)
    // Disconnect retires the status monitor but keeps the pairing usable for invitations.
    if (snapshot?.blockedReason) {
      continue
    }
    if (readyRuntimeId(snapshot) || (!connectedOnly && canSendDirectReview(environment))) {
      targets.push(target)
    }
  }
  return targets
}

export const listConnectedReviewTargets = () => listReviewTargets(true)

export async function deliverReviewRequest(
  request: DirectReviewDelivery['request'],
  targets: ReviewPeerTarget[]
): Promise<ReviewSendResult> {
  const snapshots = await window.api.runtimeEnvironments.getStatusSnapshots()
  const prototype = 'event' in request
  const results = await Promise.all(
    targets.map(async (target) => {
      try {
        const snapshot = currentSnapshot(snapshots, target)
        const runtimeId = readyRuntimeId(snapshot)
        if (snapshot?.blockedReason) {
          throw new Error('主机授权或版本已变更，请重新选择')
        }
        if (!runtimeId && prototype && request.purpose === 'submitted') {
          throw new Error('主机未连接或配对已变更')
        }
        const result = runtimeId
          ? await callRuntimeRpc<{ accepted: boolean }>(
              { kind: 'environment', environmentId: target.environmentId },
              prototype ? 'workbench.prototypeReview.receive' : 'workbench.review.receive',
              request,
              {
                timeoutMs: 15_000,
                expectedEnvironmentPairingRevision: target.pairingRevision,
                expectedEnvironmentRuntimeId: runtimeId
              }
            )
          : await window.api.teamCollaboration.sendReview({
              environmentId: target.environmentId,
              pairingRevision: target.pairingRevision,
              request
            })
        if (!result.accepted) {
          throw new Error(
            'error' in result && typeof result.error === 'string'
              ? result.error
              : '主机未确认保存通知'
          )
        }
        return { ...target, ok: true }
      } catch (error) {
        return {
          ...target,
          ok: false,
          error: error instanceof Error ? error.message : String(error)
        }
      }
    })
  )
  if (!prototype && results.some((result) => result.ok)) {
    trackUsageAction('review.request')
  }
  return { sentAt: request.sentAt, results }
}

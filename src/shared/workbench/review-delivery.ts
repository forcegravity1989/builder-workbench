import type { PublicKnownRuntimeEnvironment } from '../remote-runtime/host-catalog/runtime-environments'
import type { ReviewPeerTarget, ReviewRequestPayload } from './pr-review-request'
import type { PrototypeReviewRequest } from './prototype-review-request'

export type DirectReviewDelivery = Pick<ReviewPeerTarget, 'environmentId' | 'pairingRevision'> & {
  request: ReviewRequestPayload | PrototypeReviewRequest
}

// A single invitation must never provision a host, start a VM or open an SSH tunnel.
export function canSendDirectReview(environment: PublicKnownRuntimeEnvironment): boolean {
  return (
    environment.endpoints.length > 0 &&
    !environment.connectionDependency &&
    !environment.sshAccess &&
    !environment.pendingSshAccessOperation &&
    !environment.orcadDeployment &&
    environment.source !== 'ephemeral-vm'
  )
}

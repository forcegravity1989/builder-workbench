import { trackUsageAction } from '@/workbench/track-usage-action'
import type {
  ShareErrorCode,
  ShareListEntry,
  SharePublishResult,
  ShareRecordView,
  ShareResult,
  ShareWorkspaceTarget
} from '../../../../shared/workbench/share'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'

const LOCAL_RUNTIME = { kind: 'local' } as const

/**
 * A host-side share failure, carrying the code and the message the host chose for it. Callers show
 * the message when the host has something specific to say — an unreadable record index, for
 * instance — and fall back to their own copy otherwise.
 */
export class ShareLinkError extends Error {
  constructor(
    readonly code: ShareErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'ShareLinkError'
  }
}

export async function publishShare(request: {
  sourceKey: string
  content: string
  fileName: string
  title?: string
  attachWorkspace?: true
}): Promise<ShareResult<SharePublishResult>> {
  const result = await callRuntimeRpc<ShareResult<SharePublishResult>>(
    LOCAL_RUNTIME,
    'workbench.share.publish',
    request
  )
  if (result.ok) {
    trackUsageAction(result.value.change === 'created' ? 'artifact.share' : 'artifact.update')
  }
  return result
}

export async function getShareLink(sourceKey: string): Promise<ShareRecordView | null> {
  const result = await callRuntimeRpc<ShareResult<ShareRecordView | null>>(
    LOCAL_RUNTIME,
    'workbench.share.getLink',
    { sourceKey }
  )
  if (!result.ok) {
    throw new ShareLinkError(result.error.code, result.error.message)
  }
  return result.value
}

export async function setSharedArtifactWorkspace(
  sourceKey: string,
  shareId: string,
  workspace: ShareWorkspaceTarget | null
): Promise<ShareRecordView> {
  const result = await callRuntimeRpc<ShareResult<ShareRecordView>>(
    LOCAL_RUNTIME,
    'workbench.share.setWorkspace',
    { sourceKey, shareId, workspace }
  )
  if (!result.ok) {
    throw new ShareLinkError(result.error.code, result.error.message)
  }
  return result.value
}

export async function removeShare(sourceKey: string): Promise<ShareResult<null>> {
  const result = await callRuntimeRpc<ShareResult<null>>(LOCAL_RUNTIME, 'workbench.share.remove', {
    sourceKey
  })
  if (result.ok) {
    trackUsageAction('artifact.unshare')
  }
  return result
}

export async function listShares(): Promise<ShareListEntry[]> {
  const result = await callRuntimeRpc<ShareResult<ShareListEntry[]>>(
    LOCAL_RUNTIME,
    'workbench.share.list',
    {}
  )
  if (!result.ok) {
    throw new ShareLinkError(result.error.code, result.error.message)
  }
  return result.value
}

import type {
  ArtifactCloudOperation,
  ArtifactPublishedLink
} from '../../../../shared/artifacts/artifacts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'

const LOCAL_RUNTIME = { kind: 'local' } as const

import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import { getShareLink } from './share-server-client'
import type { ShareRecordView } from '../../../../shared/workbench/share'

export type PublishedArtifactLinkView = ArtifactPublishedLink & {
  shareId?: string
  workspaceShared?: true
  workspaceCleanupPending?: true
  workspaceAttachPending?: true
}

export function toPublishedArtifactLinkView(record: ShareRecordView): PublishedArtifactLinkView {
  return {
    shareId: record.id,
    shareUrl: record.url,
    workspaceShared: record.workspaceShared,
    workspaceCleanupPending: record.workspaceCleanupPending,
    workspaceAttachPending: record.workspaceAttachPending
  }
}

export async function getPublishedArtifactLink(
  sourceKey: string
): Promise<PublishedArtifactLinkView | null> {
  if (isWorkbenchShell()) {
    const record = await getShareLink(sourceKey)
    return record ? toPublishedArtifactLinkView(record) : null
  }
  const result = await callRuntimeRpc<ArtifactCloudOperation<ArtifactPublishedLink | null>>(
    LOCAL_RUNTIME,
    'artifacts.getPublishedLink',
    { sourceKey }
  )
  if (result.status === 'ok') {
    return result.value
  }
  throw new Error(result.status)
}

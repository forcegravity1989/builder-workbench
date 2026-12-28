import {
  normalizeRuntimePathForComparison,
  isWindowsAbsolutePathLike
} from '../../shared/file-access/cross-platform-path'
import { posix } from 'node:path'
import { fileArtifactSourceKey } from '../../shared/artifacts/file-artifact-source-key'
import { toRuntimeExecutionHostId } from '../../shared/execution-host/execution-host'
import {
  getDocPreviewGrant,
  resolveDocPreviewCandidatePath
} from '../browser/document-preview/doc-preview-grant-registry'
import type { AssetReader } from './share-html-inline'

export function previewAssetReader(id: string, sourceKey: string): AssetReader | null {
  const grant = getDocPreviewGrant(id)
  if (!grant) {
    return null
  }
  const entry = resolveDocPreviewCandidatePath(grant, grant.entryRelativePath)
  const environment = grant.owner.environmentId
  if (!entry) {
    return null
  }
  const owner = {
    runtimeEnvironmentId: environment,
    executionHostId: toRuntimeExecutionHostId(environment)
  }
  if (fileArtifactSourceKey(owner, entry) !== sourceKey) {
    if (!isWindowsAbsolutePathLike(entry)) {
      return null
    }
    try {
      const tuple: unknown = JSON.parse(sourceKey)
      const name: unknown = Array.isArray(tuple) ? tuple.at(-1) : undefined
      if (
        typeof name !== 'string' ||
        fileArtifactSourceKey(owner, name) !== sourceKey ||
        normalizeRuntimePathForComparison(name) !== normalizeRuntimePathForComparison(entry)
      ) {
        return null
      }
    } catch {
      return null
    }
  }

  // Preview URLs use slash-separated paths on every host. Keep leading .. for grant validation.
  return {
    dir: posix.dirname(grant.entryRelativePath),
    paths: { dirname: posix.dirname, resolve: posix.join },
    async read(path) {
      if (getDocPreviewGrant(id) !== grant || !resolveDocPreviewCandidatePath(grant, path)) {
        return null
      }
      try {
        const { readDocPreviewFile } =
          await import('../browser/document-preview/doc-preview-file-reader')
        const result = await readDocPreviewFile(grant, path)
        if (getDocPreviewGrant(id) === grant && result.ok && 'bytes' in result) {
          return result.bytes
        }
      } catch {
        // One unavailable resource must not discard the rest of the document.
      }
      console.warn('Workbench share skipped unavailable preview resource', path)
      return null
    }
  }
}

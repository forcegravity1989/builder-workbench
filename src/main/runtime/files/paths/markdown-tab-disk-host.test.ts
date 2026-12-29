import { expect, it } from 'vitest'
import { FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY } from '../../../../shared/file-access/files-runtime-capabilities'
import {
  FILE_WRITE_DISK_PRECONDITION_RUNTIME_CAPABILITY,
  FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY
} from '../../../../shared/file-write/file-write-disk-precondition'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { ResolvedRuntimeFileWorktree } from '../file-target'
import {
  readMarkdownTabFromDisk,
  saveMarkdownTabToDisk,
  type ListedMarkdownTab
} from './markdown-tab-disk-documents'
import { runtimeEnvironmentRevisionFailure } from '../../../ipc/runtime-environments/requests/runtime-environment-revision-guard'
import { OrchestrationError } from '../../orchestration/orchestration-error'
import { createMarkdownTabDiskHost, type MarkdownTabDiskRuntime } from './markdown-tab-disk-host'

const OWNERSHIP = FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY
const V1 = FILE_WRITE_DISK_PRECONDITION_RUNTIME_CAPABILITY
const EDITED = 'Caf\uFFFD au lait!\n'

const lossless = { expectedSignature: expect.any(String), requireLosslessUtf8: true }

function pairedDisk(
  callEnvironment: MarkdownTabDiskRuntime['callEnvironment'],
  environmentPairingRevision: MarkdownTabDiskRuntime['environmentPairingRevision']
) {
  const host = createMarkdownTabDiskHost({
    requireStore: () => {
      throw new Error('local disk is not used')
    },
    getWorkspaceSessionForWorktree: () => ({
      activeRepoId: null,
      activeWorktreeId: null,
      activeTabId: null,
      tabsByWorktree: {},
      terminalLayoutsByTabId: {},
      openFilesByWorktree: {
        wt: [
          {
            filePath: '/r/notes.md',
            relativePath: 'notes.md',
            language: 'markdown',
            worktreeId: 'wt'
          }
        ]
      }
    }),
    resolveRuntimeFileTarget: async () => ({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: runtime routes use only the host id.
      worktree: { id: 'wt' } as ResolvedRuntimeFileWorktree,
      executionHostId: toRuntimeExecutionHostId('env')
    }),
    callEnvironment,
    environmentPairingRevision
  })
  const tab: ListedMarkdownTab = {
    id: 'tab',
    mode: 'edit',
    filePath: '/r/notes.md',
    sourceFilePath: '/r/notes.md',
    sourceRelativePath: 'notes.md',
    isDirty: false
  }
  return { host, tab }
}

// Why: like the desktop editor, hosts that can't check bytes fall back to the decoded text and refuse any U+FFFD.
it.each([
  { host: 'pre-v1', capabilities: [OWNERSHIP], writes: [] },
  { host: 'v1', capabilities: [OWNERSHIP, V1], writes: [] },
  {
    host: 'identical-noop',
    capabilities: [OWNERSHIP, V1, FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY],
    writes: [
      {
        method: 'files.writeIfUnchanged',
        params: expect.objectContaining({ diskPrecondition: lossless })
      }
    ]
  }
])(
  'refuses a save that may rewrite non-UTF-8 bytes ($host)',
  async ({ capabilities, writes: expected }) => {
    const writes: { method: string; params: unknown }[] = []
    const { host, tab } = pairedDisk(
      async (_environmentId, method, params) => {
        if (method === 'status.get') {
          return { capabilities }
        }
        if (method === 'files.read') {
          return { content: 'Caf\uFFFD au lait.\n' }
        }
        writes.push({ method, params })
        return { ok: false, diskConflict: 'not-utf8' }
      },
      () => 1
    )
    const read = await readMarkdownTabFromDisk(host, 'wt', tab)

    await expect(saveMarkdownTabToDisk(host, 'wt', tab, read.version, EDITED)).rejects.toThrow(
      'not_utf8'
    )
    expect(writes).toEqual(expected)
  }
)

// A new pairing after the preflight must not receive the write authorized for its predecessor.
it('pins a remote Markdown save through the last write and refuses a changed pairing', async () => {
  const environment = {
    id: 'env',
    name: 'Peer',
    runtimeId: 'peer',
    createdAt: 1,
    updatedAt: 1,
    pairingRevision: 7,
    lastUsedAt: null,
    endpoints: [],
    preferredEndpointId: 'local'
  }
  let content = 'Owner copy'
  let change = false
  const calls: [string, number | undefined][] = []
  const { host, tab } = pairedDisk(
    async (id, method, params, revision) => {
      expect(id).toBe(environment.id)
      calls.push([method, revision])
      const failure = runtimeEnvironmentRevisionFailure(environment, revision, method)
      if (failure && !failure.ok) {
        throw new OrchestrationError(failure.error.code, failure.error.message)
      }
      if (method === 'status.get') {
        if (change) {
          environment.pairingRevision++
        }
        return { capabilities: [OWNERSHIP, V1, FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY] }
      }
      expect(params).toMatchObject({ worktree: 'id:wt', relativePath: 'notes.md' })
      if (method === 'files.read') {
        return { content }
      }
      expect(method).toBe('files.writeIfUnchanged')
      expect(params).toMatchObject({ expectedExecutionHostId: 'local', diskPrecondition: lossless })
      if (
        !params ||
        typeof params !== 'object' ||
        !('content' in params) ||
        typeof params.content !== 'string'
      ) {
        throw new Error('Missing content')
      }
      content = params.content
      return { ok: true }
    },
    () => environment.pairingRevision
  )
  const first = await readMarkdownTabFromDisk(host, 'wt', tab)
  expect(first.content).toBe('Owner copy')
  await saveMarkdownTabToDisk(host, 'wt', tab, first.version, EDITED)
  const saved = await readMarkdownTabFromDisk(host, 'wt', tab)
  expect(saved.content).toBe(EDITED)
  calls.length = 0
  change = true
  await expect(
    saveMarkdownTabToDisk(host, 'wt', tab, saved.version, 'Wrong owner')
  ).rejects.toMatchObject({ code: 'runtime_environment_changed' })
  expect(calls).toEqual([
    ['files.read', 7],
    ['status.get', 7],
    ['files.writeIfUnchanged', 7]
  ])
  expect(content).toBe(EDITED)
})

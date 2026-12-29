// @vitest-environment happy-dom
import { toast } from 'sonner'
import * as runtimeRpc from '../../../../runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '../../../../runtime/rpc/calls/runtime-rpc-result'
import { RUNTIME_SCOPE_FORBIDDEN_TOAST_ID } from './worktree-slice-constants'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  HostQualifiedDetectedWorktreeResult,
  ListDetectedWorktreesArgs
} from '../../../../../../shared/worktree/catalog/detected-worktree-provider-contract'
import type { DetectedWorktree } from '../../../../../../shared/worktree/types'
import { createWorktreeEventRuntime } from '../../../../hooks/ipc-events/workspace-catalog/worktree-event-runtime'
import { useAppStore } from '../../..'
import { selectWorktreesByRepo } from '../../../workspaces/catalog/workspace-record-fields'

function makeDetectedWorktree(repoId: string, name: string, isMain = false): DetectedWorktree {
  const path = `/repos/${repoId}/${name}`
  return {
    id: `${repoId}::${path}`,
    repoId,
    path,
    head: `head-${name}`,
    branch: `refs/heads/${name}`,
    isBare: false,
    isMainWorktree: isMain,
    displayName: name,
    displayNameMode: 'automatic',
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 1000,
    ownership: 'orca-managed',
    selectedCheckout: isMain,
    visible: true
  }
}

describe('watcher refresh never joins a pre-change detected worktree lease', () => {
  const originalState = useAppStore.getState()

  afterEach(() => {
    vi.restoreAllMocks()
    useAppStore.setState(originalState, true)
  })

  it('bypasses an in-flight pre-change lease on worktrees:changed for both add and remove', async () => {
    const repoId = 'repo-watcher-freshness'
    const mainRow = makeDetectedWorktree(repoId, 'main', true)
    const addedRow = makeDetectedWorktree(repoId, 'added', false)
    const pending: {
      args: ListDetectedWorktreesArgs
      resolve: (result: HostQualifiedDetectedWorktreeResult) => void
    }[] = []

    const listDetected = vi.fn(
      (args: ListDetectedWorktreesArgs) =>
        new Promise<HostQualifiedDetectedWorktreeResult>((resolve) => {
          pending.push({ args, resolve })
        })
    )
    const prevApi = window.api
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test exercises local worktree listing and watcher refresh paths only.
    window.api = {
      worktrees: {
        listDetected,
        cancelListDetected: vi.fn(async () => undefined),
        listLineage: vi.fn(async () => ({ revision: 1, entries: [] }))
      }
    } as unknown as Window['api']

    const fetchWorktreeLineage = vi.fn(async () => undefined)
    useAppStore.setState({
      repos: [
        {
          id: repoId,
          path: `/repos/${repoId}/main`,
          displayName: repoId,
          badgeColor: '#000',
          addedAt: 0
        }
      ],
      worktreesByRepo: { [repoId]: [mainRow] },
      detectedWorktreesByRepo: {},
      fetchWorktreeLineage,
      purgeWorktreeTerminalState: vi.fn(),
      removeWorkspaceSpaceWorktrees: vi.fn()
    })

    const unsubs: (() => void)[] = []
    const runtime = createWorktreeEventRuntime(unsubs, () => false)
    try {
      // 1. Add case: pre-change listing is in flight, then watcher fires worktrees:changed.
      const preChange = useAppStore
        .getState()
        .fetchWorktrees(repoId, { suppressRemoteLineageRefresh: true })
      expect(listDetected).toHaveBeenCalledTimes(1)

      runtime.worktreeChangeRefreshQueue.enqueue({ repoId, forceLocalOwner: true })
      // Watcher refresh must start a fresh request rather than joining the pre-change lease.
      expect(listDetected).toHaveBeenCalledTimes(2)

      // A later non-fresh caller must join the fresh post-change lease, not the pre-change one.
      const trailingCaller = useAppStore
        .getState()
        .fetchWorktrees(repoId, { suppressRemoteLineageRefresh: true })
      expect(listDetected).toHaveBeenCalledTimes(2)

      // Pre-change request ends stale; fresh watcher request carries the added worktree.
      pending[0]!.resolve({
        providerRequestId: pending[0]!.args.providerRequestId,
        executionHostId: 'local',
        status: 'stale'
      })
      pending[1]!.resolve({
        providerRequestId: pending[1]!.args.providerRequestId,
        status: 'complete',
        repoId,
        authority: { kind: 'local', executionHostId: 'local' },
        result: {
          repoId,
          authoritative: true,
          source: 'git',
          catalogVersion: { epoch: 'e1', sequence: 2 },
          worktrees: [mainRow, addedRow]
        }
      })

      expect(await preChange).toBe(false)
      expect(await trailingCaller).toBe(true)
      await vi.waitFor(() => expect(fetchWorktreeLineage).toHaveBeenCalledTimes(1))
      expect(selectWorktreesByRepo(useAppStore.getState())[repoId]?.map((w) => w.id)).toEqual([
        mainRow.id,
        addedRow.id
      ])

      // 2. Remove case: pre-change listing is in flight while a worktree is removed.
      const preRemove = useAppStore
        .getState()
        .fetchWorktrees(repoId, { suppressRemoteLineageRefresh: true })
      expect(listDetected).toHaveBeenCalledTimes(3)

      runtime.worktreeChangeRefreshQueue.enqueue({ repoId, forceLocalOwner: true })
      await vi.waitFor(() => expect(listDetected).toHaveBeenCalledTimes(4))

      pending[2]!.resolve({
        providerRequestId: pending[2]!.args.providerRequestId,
        executionHostId: 'local',
        status: 'stale'
      })
      pending[3]!.resolve({
        providerRequestId: pending[3]!.args.providerRequestId,
        status: 'complete',
        repoId,
        authority: { kind: 'local', executionHostId: 'local' },
        result: {
          repoId,
          authoritative: true,
          source: 'git',
          catalogVersion: { epoch: 'e1', sequence: 3 },
          worktrees: [mainRow]
        }
      })

      expect(await preRemove).toBe(false)
      await vi.waitFor(() => {
        expect(selectWorktreesByRepo(useAppStore.getState())[repoId]?.map((w) => w.id)).toEqual([
          mainRow.id
        ])
      })
      // M092: local provider failures become rejected leases. Only remote refreshes propagate RPC refusals.
      const executionHostId = 'runtime:watcher'
      const remoteId = 'repo-remote'
      const remoteRow: DetectedWorktree = {
        ...makeDetectedWorktree(remoteId, 'main', true),
        hostId: executionHostId
      }
      useAppStore.setState({
        repos: [
          {
            id: remoteId,
            executionHostId,
            path: remoteRow.path,
            displayName: remoteId,
            badgeColor: '#000',
            addedAt: 0
          }
        ],
        worktreesByRepo: { [remoteId]: [remoteRow] },
        detectedWorktreesByRepo: {}
      })
      const banner = vi.spyOn(toast, 'error').mockReturnValue('test')
      const rpc = vi.spyOn(runtimeRpc, 'callRuntimeRpc')
      const refreshDenied = async (message: string) => {
        fetchWorktreeLineage.mockClear()
        rpc.mockClear().mockRejectedValueOnce(
          new RuntimeRpcCallError({
            id: 'watcher',
            ok: false,
            error: { code: 'forbidden', message }
          })
        )
        runtime.worktreeChangeRefreshQueue.enqueue({ repoId: remoteId, executionHostId })
        // The watcher awaits the listing before requesting lineage, even on a refusal.
        await vi.waitFor(() =>
          expect(fetchWorktreeLineage).toHaveBeenCalledWith({ executionHostId })
        )
        expect(rpc).toHaveBeenCalledWith(
          { kind: 'environment', environmentId: 'watcher' },
          'worktree.detectedList',
          expect.objectContaining({ repo: remoteId }),
          expect.any(Object)
        )
        expect(selectWorktreesByRepo(useAppStore.getState())[remoteId]).toEqual([remoteRow])
      }
      await refreshDenied('这台主机只授予了只读访问：可以查看，不能创建、修改或发送输入。')
      expect(banner).not.toHaveBeenCalled()
      await refreshDenied('Mobile scope does not allow this method.')
      expect(banner).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ id: RUNTIME_SCOPE_FORBIDDEN_TOAST_ID })
      )
    } finally {
      window.api = prevApi
      for (const unsub of unsubs) {
        unsub()
      }
    }
  })
})

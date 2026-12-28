import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  TERMINAL_PRESENCE_CENSUS_TIMEOUT_MS,
  terminalsProvenAbsent,
  type TerminalPresenceCandidate,
  type TerminalPresenceReads
} from '../runtime/rpc/methods/orchestration/worker/session-worker-terminal-presence'
import {
  readLocalWorkspacePr,
  type BotWorkLinkStore,
  type BotWorkRepo
} from './bot-work-local-workspace'
import { BotItemLinkJoin, LINKED_WORKER_STATES_TIMEOUT_MS } from './bot-items-link-join'
import type { BotWorkRuntime } from './bot-work-runtime'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('bots.items.owner.list backend timeout & resilience', () => {
  it('degrades terminalsProvenAbsent to unconfirmed when refreshAuthoritativeTerminalInventory hangs', async () => {
    vi.useFakeTimers()
    const runtime: TerminalPresenceReads = {
      refreshAuthoritativeTerminalInventory: () => new Promise(() => {}),
      getTerminalHandleForPaneKey: () => null,
      resolveTerminalHandleByProcessIncarnation: () => null,
      resolveTerminalIdentity: (handle) => ({ handle, live: false }),
      knowsNonLocalTerminalHost: () => false
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture provides all fields read by terminalsProvenAbsent.
    const candidate = {
      worker: {
        liveness: { verdict: 'unverifiable', reason: 'missing_status' },
        host: { kind: 'local' }
      },
      durable: {
        agentTerminalHandle: 'pty:term-1',
        paneKey: 'pane-1',
        resource: { hostScope: 'local', processIncarnation: null }
      }
    } as unknown as TerminalPresenceCandidate

    const pending = terminalsProvenAbsent(runtime, [candidate])
    await vi.advanceTimersByTimeAsync(TERMINAL_PRESENCE_CENSUS_TIMEOUT_MS)
    await expect(pending).resolves.toEqual([false])
  })

  it('returns null from readLocalWorkspacePr when workspace probe hangs past timeout', async () => {
    vi.useFakeTimers()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies only the repo fields read by readLocalWorkspacePr.
    const repo = {
      id: 'repo-1',
      path: '/tmp/repo-1',
      hostId: 'ssh:remote-box'
    } as unknown as BotWorkRepo
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies only the link-store hooks read by readLocalWorkspacePr.
    const store = {
      getRepos: () => [repo],
      getGitHubCache: () => ({ pr: {} }),
      getWorktreeMeta: () => undefined,
      getAllWorktreeMeta: () => ({})
    } as unknown as BotWorkLinkStore
    const hangingShow = () => new Promise<never>(() => {})

    const pending = readLocalWorkspacePr(
      hangingShow,
      store,
      repo,
      'repo-1::/tmp/repo-1',
      { repoId: 'repo-1', worktreePath: '/tmp/repo-1' },
      new Map(),
      new Map(),
      new Map(),
      200
    )
    await vi.advanceTimersByTimeAsync(200)
    await expect(pending).resolves.toBeNull()
  })

  it('degrades BotItemLinkJoin.readLinkedWorkers gracefully when worker state read hangs', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: runtime is never called because readStates is stubbed below.
    const runtime = {
      getOrchestrationDb: () => {
        throw new Error('should not be called directly when readStates is stubbed')
      }
    } as unknown as BotWorkRuntime
    const join = new BotItemLinkJoin(runtime, () => ({ pr: {}, issue: {} }))
    // Simulate a hung orchestration readStates call.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: accessing private `states` solely to stub a hung readStates promise in test.
    const states = (join as unknown as { states: { readStates: () => Promise<never> } }).states
    vi.spyOn(states, 'readStates').mockImplementation(() => new Promise(() => {}))

    const pending = join.readLinkedWorkers(['dispatch-1'])
    await vi.advanceTimersByTimeAsync(LINKED_WORKER_STATES_TIMEOUT_MS)
    const result = await pending
    expect(result.size).toBe(0)
  })
})

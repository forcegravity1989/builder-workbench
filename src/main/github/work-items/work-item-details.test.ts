import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resolveGitHubRepoExecution: vi.fn(),
  resolveGitHubWorkItemLinkRepository: vi.fn(),
  fetchPullRequestWorkItem: vi.fn(),
  getPRDetailContext: vi.fn(),
  getPRFiles: vi.fn(),
  getPRMetadata: vi.fn(),
  getPRComments: vi.fn(),
  getPRChecksObservation: vi.fn(),
  getMentionParticipants: vi.fn()
}))

vi.mock('../repositories/github-repository-identity', () => ({
  withGitHubRepoExecution: async (
    _repoPath: string,
    _connectionId: string | null | undefined,
    _localGitOptions: unknown,
    fn: () => Promise<unknown>
  ) => fn()
}))

vi.mock('../execution/github-operation-slots', () => ({
  acquire: vi.fn(async () => undefined),
  release: vi.fn()
}))

vi.mock('../repositories/github-api-repository', () => ({
  resolveGitHubRepoExecution: mocks.resolveGitHubRepoExecution
}))

vi.mock('../repositories/github-work-item-link-repository', () => ({
  resolveGitHubWorkItemLinkRepository: mocks.resolveGitHubWorkItemLinkRepository
}))

vi.mock('../client/fetch/work-item-fetch', () => ({
  fetchPullRequestWorkItem: mocks.fetchPullRequestWorkItem
}))

vi.mock('../pull-requests/files/pull-request-detail-context', () => ({
  getPRDetailContext: mocks.getPRDetailContext
}))

vi.mock('../pull-requests/files/pull-request-file-data', () => ({
  getPRFiles: mocks.getPRFiles,
  getPRMetadata: mocks.getPRMetadata,
  mergePRFileViewedStates: (files: unknown[]) => files
}))

vi.mock('../client/fetch/get-pr-comments', () => ({
  getPRComments: mocks.getPRComments
}))

vi.mock('../client/check/get-pr-checks', () => ({
  getPRChecksObservation: mocks.getPRChecksObservation
}))

vi.mock('./work-item-participants', () => ({
  enrichItemDisplayAvatars: (item: unknown) => item,
  getMentionParticipants: mocks.getMentionParticipants,
  getWorkItemParticipants: vi.fn(async () => [])
}))

import { getWorkItemDetails } from './work-item-details'

const REPO = { host: 'github.com', owner: 'forcegravity1989', repo: 'builder-workbench' }
const HEAD_SHA = 'a'.repeat(40)
const BASE_SHA = 'b'.repeat(40)

describe('getWorkItemDetails exact PR parallel wave', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.resolveGitHubRepoExecution.mockResolvedValue({ ownerRepo: REPO, ghOptions: {} })
    mocks.resolveGitHubWorkItemLinkRepository.mockResolvedValue(REPO)
    mocks.getMentionParticipants.mockResolvedValue([])
  })

  it('starts item, detail context, files, comments, and checks concurrently without waiting for item first', async () => {
    let resolveItem!: (value: unknown) => void
    const itemDeferred = new Promise((resolve) => {
      resolveItem = resolve
    })
    mocks.fetchPullRequestWorkItem.mockReturnValue(itemDeferred)
    mocks.getPRDetailContext.mockResolvedValue({
      participants: [],
      viewedStates: { pullRequestId: 'PR_1', viewedStates: new Map() },
      metadata: { body: 'PR body', headSha: HEAD_SHA, baseSha: BASE_SHA }
    })
    mocks.getPRFiles.mockResolvedValue([
      { path: 'a.ts', status: 'modified', additions: 1, deletions: 0, isBinary: false }
    ])
    mocks.getPRComments.mockResolvedValue([])
    mocks.getPRChecksObservation.mockResolvedValue({
      checks: [{ name: 'CI', status: 'completed', conclusion: 'success', url: null }],
      summary: { headSha: HEAD_SHA, value: { total: 1, passed: 1, failed: 0, pending: 0 } }
    })

    const detailsPromise = getWorkItemDetails('/repo', 1228, 'pr', null, {}, undefined, REPO, false)
    // Flush microtasks so parallel reads start while fetchPullRequestWorkItem is still pending.
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(mocks.fetchPullRequestWorkItem).toHaveBeenCalledTimes(1)
    expect(mocks.getPRDetailContext).toHaveBeenCalledTimes(1)
    expect(mocks.getPRFiles).toHaveBeenCalledTimes(1)
    expect(mocks.getPRComments).toHaveBeenCalledTimes(1)
    expect(mocks.getPRChecksObservation).toHaveBeenCalledTimes(1)

    resolveItem({
      number: 1228,
      type: 'pr',
      title: 'Test PR',
      state: 'merged',
      url: 'https://github.com/forcegravity1989/builder-workbench/pull/1228',
      headSha: HEAD_SHA
    })

    const result = await detailsPromise
    expect(result?.body).toBe('PR body')
    expect(result?.files).toHaveLength(1)
    expect(result?.checks).toHaveLength(1)
    expect(result?.item.checksSummary).toEqual({ total: 1, passed: 1, failed: 0, pending: 0 })
  })

  it('returns null cleanly when exact PR lookup fails without leaking rejections', async () => {
    mocks.fetchPullRequestWorkItem.mockRejectedValue(new Error('HTTP 404: Not Found'))
    mocks.getPRDetailContext.mockRejectedValue(new Error('HTTP 404'))
    mocks.getPRFiles.mockRejectedValue(new Error('HTTP 404'))
    mocks.getPRComments.mockRejectedValue(new Error('HTTP 404'))
    mocks.getPRChecksObservation.mockRejectedValue(new Error('HTTP 404'))

    const result = await getWorkItemDetails(
      '/repo',
      99000122,
      'pr',
      null,
      {},
      undefined,
      REPO,
      false
    )
    expect(result).toBeNull()
  })
})

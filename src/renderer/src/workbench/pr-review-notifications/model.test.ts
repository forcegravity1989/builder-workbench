import { describe, expect, it, vi } from 'vitest'
import type { ReviewIncomingRequest } from '../../../../shared/workbench/pr-review-request'
import { classifyCyclePr } from '../../../../shared/workbench/cycle-pr-review'
import {
  parseAndDiffAcceptancePr,
  parseAndDiffPlanningPr
} from '../../../../shared/workbench/cycle-material-diff'
import { GitHubWorkItemTargetError } from '../../../../shared/github/work-items/work-item-target'
import { diffCardClass } from '../version-cycle/cycle-review-diff-context'
import { parseCodeHubMrState } from './codehub-review'
import {
  applyIncomingRequest,
  applyReviewReadback,
  isIncomingReviewCompleted,
  reconcileIncomingRequests,
  reviewReadbackKey,
  summarizeReviewReadbackError,
  EMPTY_REVIEW_NOTIFICATIONS
} from './model'

const { callRuntimeRpcMock, lookupByOwnerRepoMock, lookupForSourceMock } = vi.hoisted(() => ({
  callRuntimeRpcMock: vi.fn(),
  lookupByOwnerRepoMock: vi.fn(),
  lookupForSourceMock: vi.fn()
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: callRuntimeRpcMock
}))

vi.mock('@/lib/work-items/github/github-work-item-source-lookup', () => ({
  lookupGitHubWorkItemByOwnerRepoForSource: lookupByOwnerRepoMock,
  lookupGitHubWorkItemForSource: lookupForSourceMock
}))

import {
  canonicalReviewRepoIdentity,
  clearResolvedReviewRepoAliases,
  findRegisteredReviewRepo,
  readReviewTracking,
  rememberResolvedReviewRepoAlias,
  resolveRegisteredReviewTarget,
  shouldRetryReviewNoteOnReposChange
} from './review-target'
import type { Repo } from '../../../../shared/repository/repo-types'

function request(prNumber: number, round = 1): ReviewIncomingRequest {
  return {
    repo: { host: 'github.com', path: 'team/workbench' },
    prNumber,
    title: `Review ${prNumber}`,
    sourceBranch: 'feature',
    targetBranch: 'main',
    sender: 'Alice',
    senderId: 'peer',
    cycleId: '11111111-1111-4111-8111-111111111111',
    cycleStartedAt: '2026-11-18T00:00:00.000Z',
    round,
    sentAt: '2026-11-18T00:00:00.000Z',
    receivedAt: '2026-11-18T00:00:01.000Z'
  }
}

describe('incoming review reconciliation', () => {
  it('drops notes the runtime inbox no longer holds, keeps an unchanged inbox intact, and completes only on a definitive merged/closed readback', async () => {
    const state = applyIncomingRequest(
      applyIncomingRequest(EMPTY_REVIEW_NOTIFICATIONS, request(1)),
      request(2)
    )

    const reconciled = reconcileIncomingRequests(state, [request(1)])
    expect(reconciled.incoming.map((note) => note.prNumber)).toEqual([1])
    expect(reconcileIncomingRequests(state, [request(1), request(2)])).toBe(state)

    const readback = {
      openCommentCount: null,
      merged: false,
      prState: 'open' as const,
      checksState: null,
      checkedAt: '2026-11-18T00:00:00.000Z'
    }
    expect(isIncomingReviewCompleted(null)).toBe(false)
    expect(isIncomingReviewCompleted({ ...readback, prState: 'draft' })).toBe(false)
    expect(isIncomingReviewCompleted({ ...readback, prState: 'open' })).toBe(false)
    expect(isIncomingReviewCompleted({ ...readback, prState: 'closed' })).toBe(true)
    expect(isIncomingReviewCompleted({ ...readback, merged: true, prState: 'merged' })).toBe(true)

    expect(parseCodeHubMrState({ state: 'opened' })).toBe('open')
    expect(parseCodeHubMrState({ state: 'open' })).toBe('open')
    expect(parseCodeHubMrState({ state: 'reopened' })).toBe('open')
    expect(parseCodeHubMrState({ state: 'locked' })).toBe('locked')
    expect(parseCodeHubMrState({ state: 'MERGING' })).toBe('locked')
    expect(parseCodeHubMrState({ state: 'draft' })).toBe('draft')
    expect(parseCodeHubMrState({ state: 'closed' })).toBe('closed')
    expect(parseCodeHubMrState({ state: 'merged' })).toBe('merged')
    expect(() => parseCodeHubMrState({ state: 'unknown' })).toThrow(
      'CodeHub 未返回可确认的 MR 状态'
    )
    expect(() => parseCodeHubMrState({ state: 'weird_state' })).toThrow(
      'CodeHub 未返回可确认的 MR 状态（weird_state）'
    )

    // Cycle PR classification (plan & acceptance)
    expect(
      classifyCyclePr({
        headRefName: 'bw/v1.6.0/plan',
        files: [{ path: '.bw/planning/v1.6.0/data.json', status: 'added' }]
      })
    ).toEqual({
      workflow: 'plan',
      version: 'v1.6.0',
      filePath: '.bw/planning/v1.6.0/data.json',
      fileStatus: 'added',
      oldPath: undefined
    })
    expect(
      classifyCyclePr({
        headRefName: 'feat/custom-branch',
        files: [{ path: '.bw/planning/v1.5.0/acceptance.json', status: 'modified' }]
      })
    ).toEqual({
      workflow: 'acceptance',
      version: 'v1.5.0',
      filePath: '.bw/planning/v1.5.0/acceptance.json',
      fileStatus: 'modified',
      oldPath: undefined
    })
    expect(classifyCyclePr({ headRefName: 'bw/v1.6.0/acceptance' })).toEqual({
      workflow: 'acceptance',
      version: 'v1.6.0',
      filePath: '.bw/planning/v1.6.0/acceptance.json'
    })
    expect(
      classifyCyclePr({
        headRefName: 'bw/v1.6.0/plan',
        files: [
          { path: '.bw/planning/v1.6.0/acceptance.json', status: 'modified' },
          { path: '.bw/planning/v1.6.0/data.json', status: 'modified' }
        ]
      })?.workflow
    ).toBe('plan')
    expect(
      classifyCyclePr({
        headRefName: 'feat/normal-code-pr',
        files: [{ path: 'src/index.ts', status: 'modified' }]
      })
    ).toBeNull()

    // Structured planning material diff
    const basePlan = {
      schema_version: 3 as const,
      version: 'v1.6.0',
      cycleId: 'cycle-160',
      timeWindow: { start: '2026-12-01', end: '2026-12-14' },
      summary: { progress: '旧进展', risks: '旧风险' },
      goals: [
        {
          goalId: 'g1',
          title: '目标一',
          owner: 'alice',
          deadline: '2026-12-10',
          acceptance: '旧标准',
          deliverable: '旧交付',
          metricTargets: []
        },
        {
          goalId: 'g2',
          title: '待删目标',
          owner: 'bob',
          acceptance: '标准二',
          metricTargets: []
        }
      ],
      tasks: [],
      minutes: {
        consensus: ['保留共识', '删除共识'],
        followups: [{ id: 'f1', text: '旧遗留', closed: false }],
        confirmed: false
      }
    }
    const headPlan = {
      ...basePlan,
      summary: { progress: '新进展', risks: '旧风险' },
      goals: [
        { ...basePlan.goals[0], acceptance: '新标准' },
        {
          goalId: 'g3',
          title: '新增目标三',
          owner: 'carol',
          acceptance: '标准三',
          metricTargets: []
        }
      ],
      minutes: {
        consensus: ['保留共识', '新增共识'],
        followups: [{ id: 'f1', text: '旧遗留', closed: true }],
        confirmed: true
      }
    }
    const planDiff = parseAndDiffPlanningPr(JSON.stringify(basePlan), JSON.stringify(headPlan))
    expect(planDiff.ok).toBe(true)
    if (planDiff.ok && planDiff.diff.kind === 'plan') {
      expect(planDiff.diff.progress).toEqual({
        status: 'modified',
        before: '旧进展',
        after: '新进展'
      })
      expect(planDiff.diff.goals.map((g) => [g.goalId, g.status])).toEqual([
        ['g1', 'modified'],
        ['g3', 'added'],
        ['g2', 'removed']
      ])
      expect(planDiff.diff.minutes.confirmed).toEqual({
        status: 'modified',
        before: false,
        after: true
      })
    }
    expect(parseAndDiffPlanningPr(null, '{invalid').ok).toBe(false)

    // Structured acceptance material diff
    const rev1 = 'sha256:1111111111111111111111111111111111111111111111111111111111111111'
    const rev2 = 'sha256:2222222222222222222222222222222222222222222222222222222222222222'
    const baseAcceptance = {
      schema_version: 3 as const,
      version: 'v1.5.0',
      cycleId: 'cycle-150',
      planRef: {
        kind: 'committed' as const,
        version: 'v1.5.0',
        cycleId: 'cycle-150',
        revision: rev1,
        sourceCommit: '1111111111111111111111111111111111111111'
      },
      preparedArtifacts: [],
      results: [
        {
          goalId: 'g1',
          readings: [],
          decision: {
            outcome: 'pending' as const,
            source: 'human',
            recordedAt: '2026-12-10T10:00:00Z',
            materialRevision: rev1,
            reason: '待复测'
          },
          note: '旧备注',
          nextStep: '旧下一步'
        }
      ]
    }
    const headAcceptance = {
      ...baseAcceptance,
      demoEnv: { kind: 'url' as const, label: '预发环境', url: 'https://demo.example.com' },
      results: [
        {
          goalId: 'g1',
          readings: [],
          decision: {
            outcome: 'met' as const,
            source: 'human',
            recordedAt: '2026-12-12T10:00:00Z',
            materialRevision: rev2,
            reason: '验收通过'
          },
          note: '已全部验收通过',
          nextStep: ''
        },
        {
          goalId: 'g2',
          readings: [],
          decision: {
            outcome: 'met' as const,
            source: 'human',
            recordedAt: '2026-12-12T10:05:00Z',
            materialRevision: rev2,
            reason: '验收通过'
          },
          note: '新增验收结果',
          nextStep: ''
        }
      ]
    }
    const acceptanceDiff = parseAndDiffAcceptancePr(
      JSON.stringify(baseAcceptance),
      JSON.stringify(headAcceptance)
    )
    expect(acceptanceDiff.ok).toBe(true)
    if (acceptanceDiff.ok && acceptanceDiff.diff.kind === 'acceptance') {
      expect(acceptanceDiff.diff.demoEnv.status).toBe('added')
      expect(acceptanceDiff.diff.results.map((r) => [r.goalId, r.status])).toEqual([
        ['g1', 'modified'],
        ['g2', 'added']
      ])
    }
    expect(parseAndDiffAcceptancePr(null, null).ok).toBe(false)

    // Diff overlay modifiers used by reused PlanningBoard / AcceptancePage cards
    expect(diffCardClass('added')).toBe(' cpr-diff-added')
    expect(diffCardClass('modified')).toBe(' cpr-diff-modified')
    expect(diffCardClass('removed')).toBe(' cpr-diff-removed')
    expect(diffCardClass('unchanged')).toBe('')
    expect(diffCardClass(null)).toBe('')

    // Readback error summary directly surfaces real failure causes
    expect(summarizeReviewReadbackError('gh: API rate limit exceeded for GitHub (HTTP 429)')).toBe(
      'GitHub 接口已限流，请稍后重试'
    )
    expect(summarizeReviewReadbackError('HTTP 429 Too Many Requests')).toBe(
      '接口已限流，请稍后重试'
    )
    expect(summarizeReviewReadbackError('gh auth login required (401 Bad credentials)')).toBe(
      '认证或权限已失效，请检查登录状态'
    )
    expect(summarizeReviewReadbackError('fetch failed: ETIMEDOUT')).toBe('网络连接失败或请求超时')
    expect(summarizeReviewReadbackError('主机未连接或配对已变更')).toBe(
      '关联主机未连接或授权已变更'
    )
    expect(
      summarizeReviewReadbackError(
        "Couldn't load forcegravity1989/builder-workbench#1348 from this server."
      )
    ).toBe('未找到对应 PR 或仓库已改名')
    expect(summarizeReviewReadbackError('GitHub 未返回通知指定的 PR #1348')).toBe(
      '未找到对应 PR 或仓库已改名'
    )
    expect(summarizeReviewReadbackError('暂时无法访问该项目（未在工作台接入或仓库已改名）')).toBe(
      '暂时无法访问该项目（未在工作台接入或仓库已改名）'
    )
    expect(summarizeReviewReadbackError('检视线程数据不完整，意见数未知')).toBe(
      '检视线程数据不完整，意见数未知'
    )
    expect(summarizeReviewReadbackError('Error: unexpected upstream payload\nat line 2')).toBe(
      '读取失败：unexpected upstream payload'
    )

    // Readback failure retains last checkedAt, and subsequent success clears readbackError
    const single = applyIncomingRequest(EMPTY_REVIEW_NOTIFICATIONS, request(1348))
    const note1348 = single.incoming[0]!
    const key1348 = reviewReadbackKey(note1348)
    const afterOk = applyReviewReadback(single, 'incoming', key1348, readback, null)
    const afterFail = applyReviewReadback(
      afterOk,
      'incoming',
      key1348,
      null,
      'gh: API rate limit exceeded'
    )
    expect(afterFail.incoming[0]?.readback?.checkedAt).toBe(readback.checkedAt)
    expect(afterFail.incoming[0]?.readbackError).toBe('gh: API rate limit exceeded')
    const recoveredReadback = { ...readback, checkedAt: '2026-12-29T07:00:00.000Z' }
    const afterRecover = applyReviewReadback(
      afterFail,
      'incoming',
      key1348,
      recoveredReadback,
      null
    )
    expect(afterRecover.incoming[0]?.readbackError).toBeNull()
    expect(afterRecover.incoming[0]?.readback?.checkedAt).toBe('2026-12-29T07:00:00.000Z')

    // Renamed GitHub repo alias resolves registered repo while keeping unregistered repos hidden
    clearResolvedReviewRepoAliases()
    const oldIdentity = { host: 'github.com', path: 'forcegravity1989/builder-workbench' }
    const newIdentity = { host: 'github.com', path: 'forcegravity1989/monica' }
    const monicaRepo: Repo = {
      id: 'repo-monica',
      path: '/workspace/monica',
      displayName: 'monica',
      badgeColor: '#000000',
      addedAt: 0,
      gitRemoteIdentity: {
        remoteName: 'origin',
        canonicalKey: 'github.com/forcegravity1989/monica',
        originUrl: 'https://github.com/forcegravity1989/monica.git',
        remoteUrl: 'https://github.com/forcegravity1989/monica.git'
      }
    }
    expect(findRegisteredReviewRepo(oldIdentity, [monicaRepo])).toBeNull()
    rememberResolvedReviewRepoAlias(oldIdentity, newIdentity)
    expect(canonicalReviewRepoIdentity(oldIdentity)).toEqual(newIdentity)
    expect(findRegisteredReviewRepo(oldIdentity, [monicaRepo])?.id).toBe('repo-monica')
    expect(
      findRegisteredReviewRepo({ host: 'github.com', path: 'other/unregistered' }, [monicaRepo])
    ).toBeNull()
    clearResolvedReviewRepoAliases()

    // In-place gitRemoteIdentity replacement (same repos.length) triggers automatic retry for errored notes
    const legacyRepo: Repo = {
      ...monicaRepo,
      gitRemoteIdentity: {
        remoteName: 'origin',
        canonicalKey: 'github.com/forcegravity1989/builder-workbench',
        originUrl: 'https://github.com/forcegravity1989/builder-workbench.git',
        remoteUrl: 'https://github.com/forcegravity1989/builder-workbench.git'
      }
    }
    expect(
      shouldRetryReviewNoteOnReposChange(
        { repo: oldIdentity, readbackError: 'GitHub 未返回通知指定的 PR #1348' },
        [legacyRepo],
        [monicaRepo]
      )
    ).toBe(true)
    expect(
      shouldRetryReviewNoteOnReposChange(
        { repo: oldIdentity, readbackError: 'GitHub 未返回通知指定的 PR #1348' },
        [monicaRepo],
        [{ ...monicaRepo, displayName: 'Monica Renamed Display Only' }]
      )
    ).toBe(false)

    // Full resolveRegisteredReviewTarget RPC chain: resolves renamed repo, guards unregistered repo, propagates rate limit
    callRuntimeRpcMock.mockReset()
    callRuntimeRpcMock.mockResolvedValueOnce({ canonical: newIdentity })
    const resolvedTarget = await resolveRegisteredReviewTarget(oldIdentity, [monicaRepo])
    expect(resolvedTarget).toEqual({ repo: monicaRepo, identity: newIdentity })
    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'local' },
      'workbench.review.resolveRepo',
      {
        repo: 'repo-monica',
        owner: 'forcegravity1989',
        ownerRepo: 'builder-workbench',
        host: 'github.com'
      },
      { timeoutMs: 15_000 }
    )
    clearResolvedReviewRepoAliases()

    callRuntimeRpcMock.mockResolvedValueOnce({
      canonical: { host: 'github.com', path: 'other/private-repo' }
    })
    await expect(resolveRegisteredReviewTarget(oldIdentity, [monicaRepo])).rejects.toThrow(
      '项目 other/private-repo 未接入工作台'
    )
    clearResolvedReviewRepoAliases()

    callRuntimeRpcMock.mockRejectedValueOnce(new Error('gh: API rate limit exceeded (HTTP 429)'))
    await expect(resolveRegisteredReviewTarget(oldIdentity, [monicaRepo])).rejects.toThrow(
      'rate limit'
    )
    clearResolvedReviewRepoAliases()

    // Full readReviewTracking redirect fallback chain (local remote still old name, GitHub redirected to monica)
    lookupByOwnerRepoMock.mockReset()
    lookupForSourceMock.mockReset()
    callRuntimeRpcMock.mockReset()
    lookupByOwnerRepoMock.mockRejectedValueOnce(
      new GitHubWorkItemTargetError({
        repository: { host: 'github.com', owner: 'forcegravity1989', repo: 'builder-workbench' },
        type: 'pr',
        number: 1348
      })
    )
    callRuntimeRpcMock.mockResolvedValueOnce({ canonical: newIdentity }).mockResolvedValueOnce({
      complete: true,
      comments: [
        {
          id: 'c1',
          threadId: 't1',
          author: 'reviewer',
          body: 'nit',
          createdAt: '2026-12-28T07:00:00.000Z',
          isResolved: false
        }
      ]
    })
    lookupForSourceMock.mockResolvedValueOnce({
      id: 'pr-1348',
      repoId: legacyRepo.id,
      number: 1348,
      type: 'pr',
      state: 'open',
      title: 'Fix',
      url: 'https://github.com/forcegravity1989/monica/pull/1348',
      checksSummary: { state: 'success' }
    })
    const tracked = await readReviewTracking(
      legacyRepo,
      oldIdentity,
      1348,
      '2026-12-28T06:35:50.433Z'
    )
    expect(tracked.prState).toBe('open')
    expect(tracked.merged).toBe(false)
    expect(tracked.checksState).toBe('success')
    expect(tracked.openCommentCount).toBe(1)
    expect(callRuntimeRpcMock).toHaveBeenLastCalledWith(
      { kind: 'local' },
      'workbench.review.comments',
      {
        repo: legacyRepo.id,
        prNumber: 1348,
        prRepo: { host: 'github.com', owner: 'forcegravity1989', repo: 'monica' },
        noCache: true
      },
      { timeoutMs: 30_000 }
    )
    clearResolvedReviewRepoAliases()
  })
})

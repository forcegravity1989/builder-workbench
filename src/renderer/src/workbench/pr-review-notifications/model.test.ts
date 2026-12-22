import { describe, expect, it } from 'vitest'
import type { ReviewIncomingRequest } from '../../../../shared/workbench/pr-review-request'
import { classifyCyclePr } from '../../../../shared/workbench/cycle-pr-review'
import {
  parseAndDiffAcceptancePr,
  parseAndDiffPlanningPr
} from '../../../../shared/workbench/cycle-material-diff'
import { diffCardClass } from '../version-cycle/cycle-review-diff-context'
import { parseCodeHubMrState } from './codehub-review'
import {
  applyIncomingRequest,
  isIncomingReviewCompleted,
  reconcileIncomingRequests,
  EMPTY_REVIEW_NOTIFICATIONS
} from './model'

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
  it('drops notes the runtime inbox no longer holds, keeps an unchanged inbox intact, and completes only on a definitive merged/closed readback', () => {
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
  })
})

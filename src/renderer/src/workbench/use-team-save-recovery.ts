import { useState } from 'react'
import { resolveTeamCollaborationError } from '../../../shared/team-collaboration-error'
import type { TeamDirectory, TeamDirectoryProject } from '../../../shared/team-directory'
import {
  includesProjectSources,
  registrationReplaced,
  sameProjectSource
} from './team-project-registration'

type ReadResult = Awaited<ReturnType<typeof window.api.teamCollaboration.readDirectory>>
export type TeamSaveGoal =
  | { type: 'host' }
  | {
      type: 'register'
      projects: TeamDirectoryProject[]
      remainingIds: string[]
      finishLocal: () => Promise<void>
    }
  | { type: 'remove'; project: TeamDirectoryProject }

type PendingCheck = {
  goal: TeamSaveGoal
  action: 'verify-save' | 'review-directory'
  message: string
}

function matchesGoal(
  goal: TeamSaveGoal,
  draft: TeamDirectory,
  latest: TeamDirectory,
  memberId: string
) {
  if (goal.type === 'remove') {
    return (
      !registrationReplaced(draft.projects, latest.projects, goal.project) &&
      !latest.projects.some((row) => sameProjectSource(row, goal.project))
    )
  }
  if (goal.type === 'register') {
    return includesProjectSources(latest.projects, goal.projects)
  }
  const target = draft.hosts.find((host) => host.member_id === memberId)
  const remote = latest.hosts.find((host) => host.member_id === memberId)
  return Boolean(
    target &&
    remote &&
    (target.host_id || '') === (remote.host_id || '') &&
    (target.orca_endpoint || '') === (remote.orca_endpoint || '')
  )
}

export function useTeamSaveRecovery(
  draft: TeamDirectory | null,
  memberId: string | null,
  accept: (latest: ReadResult, goal: TeamSaveGoal | null) => void
) {
  const [pending, setPending] = useState<PendingCheck | null>(null)
  const [review, setReview] = useState<ReadResult | null>(null)
  const [checking, setChecking] = useState(false)

  function failed(cause: unknown, goal: TeamSaveGoal) {
    const { action, reason } = resolveTeamCollaborationError(cause)
    if (action !== 'verify-save' && action !== 'review-directory') {
      return
    }
    setPending({ goal, action, message: reason ?? '请核对群目录。' })
  }

  async function check() {
    if (!pending || !draft || !memberId || checking) {
      return
    }
    setChecking(true)
    try {
      const groupId = draft.team_group_id
      const spaceId = draft.team_space_id
      const latest = await window.api.teamCollaboration.readDirectory({
        groupId,
        spaceId,
        preview: true,
        refresh: true
      })
      if (
        latest.currentMemberId !== memberId ||
        latest.directory.team_group_id !== groupId ||
        latest.directory.team_space_id !== spaceId
      ) {
        throw new Error('团队或登录身份已变化，请重新打开团队设置。')
      }
      if (
        pending.action === 'verify-save' &&
        latest.fileId &&
        matchesGoal(pending.goal, draft, latest.directory, memberId)
      ) {
        if (pending.goal.type === 'register') {
          try {
            await pending.goal.finishLocal()
          } catch {
            setPending({ ...pending, message: '群目录已保存，本机项目类型未更新。请再次核对。' })
            return
          }
        }
        accept(latest, pending.goal)
        setPending(null)
      } else {
        // Viewing a newer revision must never rebase an unsaved edit implicitly.
        setReview(latest)
      }
    } catch (cause) {
      const reason = resolveTeamCollaborationError(cause).reason ?? '请检查内网连接后再试。'
      setPending({ ...pending, message: `未能核对，已保留当前修改。${reason}` })
    } finally {
      setChecking(false)
    }
  }

  function finishReview(loadLatest: boolean) {
    if (loadLatest && review) {
      accept(review, null)
    }
    setReview(null)
    setPending(null)
  }

  return {
    pending,
    checking,
    failed,
    check,
    review,
    finishReview,
    label: pending?.action === 'verify-save' ? '核对保存结果' : '查看最新内容'
  }
}

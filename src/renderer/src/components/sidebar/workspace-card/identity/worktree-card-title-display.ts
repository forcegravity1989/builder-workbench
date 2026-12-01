import {
  getNumberedIssueDisplayTitle,
  isAutomaticLinkedIssueWorkspaceLabel,
  isNumberedGitIssue
} from '../../../../../../shared/workspace/naming/workspace-name'
import type { Worktree, WorkspaceLinkedItem } from '../../../../../../shared/worktree/types'

type WorktreeCardTitleDisplayInput = {
  storedDisplayName: string | null | undefined
  displayNameMode?: Worktree['displayNameMode']
  linkedWorkItem?: WorkspaceLinkedItem | null
  branchName: string | null | undefined
  linearIssueTitle?: string | null
  jiraIssueTitle?: string | null
  issueTitle?: string | null
  reviewTitle?: string | null
}

function normalizeComparableTitle(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

function normalizeTitle(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) {
    return null
  }
  if (/^(Loading .+|.+ details unavailable)$/i.test(trimmed)) {
    return null
  }
  return trimmed
}

function isBranchTitle(
  normalizedDisplayName: string | null,
  normalizedBranchName: string | null
): boolean {
  return normalizedDisplayName !== null && normalizedDisplayName === normalizedBranchName
}

export function coerceWorktreeCardVisibleTitle(value: string | null | undefined): string {
  // Legacy paths can bypass title selection; normalize nullish persisted titles before trim/rename consumers.
  return typeof value === 'string' ? value : ''
}

export function getWorktreeCardTitleDisplay({
  storedDisplayName,
  displayNameMode,
  linkedWorkItem,
  branchName,
  linearIssueTitle,
  jiraIssueTitle,
  issueTitle,
  reviewTitle
}: WorktreeCardTitleDisplayInput): string {
  const normalizedStoredDisplayName = normalizeComparableTitle(storedDisplayName)
  const normalizedBranchName = normalizeComparableTitle(branchName)
  const visibleStoredDisplayName = coerceWorktreeCardVisibleTitle(storedDisplayName)

  // Linked numbered issues are named after the task, not the branch slug that
  // `slugifyForWorkspaceName` produced. Pinned/custom names still win.
  if (isNumberedGitIssue(linkedWorkItem)) {
    const isAutomatic =
      isAutomaticLinkedIssueWorkspaceLabel({
        storedDisplayName,
        displayNameMode,
        branchName,
        linkedWorkItem
      }) ||
      // A stored label that is just the branch slug carries no user intent even
      // when recorded as pinned (issue-start prefills the seed as generated).
      isBranchTitle(normalizedStoredDisplayName, normalizedBranchName)
    if (!isAutomatic) {
      return visibleStoredDisplayName
    }
    // Persisted linked metadata is available before the provider read finishes, so
    // an offline or failed fetch keeps the task title instead of collapsing to the slug.
    const confirmedTitle = normalizeTitle(issueTitle) ?? normalizeTitle(linkedWorkItem.title)
    if (confirmedTitle) {
      return getNumberedIssueDisplayTitle({
        type: 'issue',
        provider: linkedWorkItem.provider,
        number: linkedWorkItem.number,
        title: confirmedTitle
      })
    }
  }

  if (!normalizedBranchName) {
    return normalizedStoredDisplayName ? visibleStoredDisplayName : ''
  }

  // User-set names win even when they match the branch; mode is absent from older hosts.
  if (
    normalizedStoredDisplayName &&
    (displayNameMode === 'fixed' ||
      !isBranchTitle(normalizedStoredDisplayName, normalizedBranchName))
  ) {
    return visibleStoredDisplayName
  }

  // Prefer confirmed task/review subjects; branch identity remains available in details.
  return (
    normalizeTitle(linearIssueTitle) ??
    normalizeTitle(jiraIssueTitle) ??
    normalizeTitle(issueTitle) ??
    normalizeTitle(reviewTitle) ??
    (normalizedStoredDisplayName ? visibleStoredDisplayName : '')
  )
}

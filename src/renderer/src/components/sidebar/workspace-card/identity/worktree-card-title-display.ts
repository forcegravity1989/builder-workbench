import { isNumberedGitIssue } from '../../../../../../shared/workspace/naming/workspace-name'
import type { Worktree, WorkspaceLinkedItem } from '../../../../../../shared/worktree/types'

type WorktreeCardTitleDisplayInput = {
  storedDisplayName: string | null | undefined
  displayNameMode: Worktree['displayNameMode']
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

export function resolveWorktreeCardVisibleTitle({
  newCardStyle,
  linkedWorkItem,
  cardTitleDisplay,
  storedDisplayName
}: {
  newCardStyle: boolean
  linkedWorkItem: WorkspaceLinkedItem | null | undefined
  cardTitleDisplay: string
  storedDisplayName: string | null | undefined
}): string {
  // Why: numbered Issue workspaces get automatic labels from creation; the legacy card would show only that seed.
  return newCardStyle || isNumberedGitIssue(linkedWorkItem)
    ? cardTitleDisplay
    : coerceWorktreeCardVisibleTitle(storedDisplayName)
}

function formatNumberedGitIssueTitle(number: number, title: string): string {
  const prefix = `#${number}`
  return new RegExp(`^${prefix}(?:$|[\\s:：\\-–—])`).test(title) ? title : `${prefix} ${title}`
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

  if (isNumberedGitIssue(linkedWorkItem)) {
    const isAutomatic =
      displayNameMode === undefined
        ? !normalizedStoredDisplayName ||
          isBranchTitle(normalizedStoredDisplayName, normalizedBranchName)
        : displayNameMode === 'automatic'
    if (!isAutomatic) {
      return visibleStoredDisplayName
    }
    // Why: linked metadata is persisted, so the title survives while the provider read is pending or unavailable.
    const confirmedTitle = normalizeTitle(issueTitle) ?? normalizeTitle(linkedWorkItem.title)
    if (confirmedTitle) {
      return formatNumberedGitIssueTitle(linkedWorkItem.number, confirmedTitle)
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

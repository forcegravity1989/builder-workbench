import type { Worktree } from '../types'

export function isFolderWorkspaceFilterRow(
  worktree: Pick<Worktree, 'id' | 'priorWorktreeIds'>
): boolean {
  return (
    worktree.id.startsWith('folder:') ||
    worktree.priorWorktreeIds?.some((id) => id.startsWith('folder:')) === true
  )
}

export function matchesWorkspaceRepoFilter(
  worktree: Pick<Worktree, 'repoId' | 'taskFolderMembers'>,
  isSelected: (repoId: string) => boolean
): boolean {
  return (
    isSelected(worktree.repoId) ||
    worktree.taskFolderMembers?.some(
      (member) => member.kind === 'git' && member.repoId !== undefined && isSelected(member.repoId)
    ) === true
  )
}

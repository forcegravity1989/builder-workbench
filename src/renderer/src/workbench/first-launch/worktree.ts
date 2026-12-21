import { useAppStore } from '@/store'
export async function createLocalTree(
  repoId: string,
  name: string,
  branch: string,
  base: string,
  branchIntent: 'create-exact' | 'open-existing-v2'
) {
  const { worktree } = await useAppStore
    .getState()
    .createWorktree(
      repoId,
      name,
      base,
      'skip',
      undefined,
      'unknown',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      branch,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { executionHostId: 'local', branchIntent }
    )
  return worktree
}

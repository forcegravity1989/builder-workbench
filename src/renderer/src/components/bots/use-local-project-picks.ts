// The projects on this computer a bot can be bound to, each already turned into the binding its
// skills read: picking a project carries its name, path and proven repo identity, so nothing about
// the project has to be typed by hand.
import { useMemo } from 'react'
import { useAppStore } from '@/store'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import type { WelinkProjectBindingDraft } from '../../../../shared/workbench/welink-project-bot'
import { welinkBindingFromProject } from '../../../../shared/workbench/welink-project-bot'
import { isWallRowVisible } from '@/workbench/workbench-wall-projects'

export type LocalProjectPick = {
  repoId: string
  label: string
  binding: WelinkProjectBindingDraft
}

export function useLocalProjectPicks(): LocalProjectPick[] {
  const repos = useAppStore((state) => state.repos)
  return useMemo(
    () =>
      repos
        .filter(
          (repo) =>
            isWallRowVisible(repo) && getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID
        )
        .map((repo) => ({
          repoId: repo.id,
          label: repo.displayName,
          binding: welinkBindingFromProject({
            displayName: repo.displayName,
            path: repo.path,
            canonicalKey: repo.gitRemoteIdentity?.canonicalKey,
            remoteUrl: repo.gitRemoteIdentity?.remoteUrl
          })
        })),
    [repos]
  )
}

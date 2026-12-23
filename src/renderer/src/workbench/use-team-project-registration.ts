import { formatTeamCollaborationError } from '../../../shared/team-collaboration-error'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { nativeProjectManifest, sharedProjectId } from '../../../shared/workbench/team-project'
import { shareNativeProject, changeProjectRegistration } from './team-project-sharing'
import { appStoreActions } from '@/store/actions'
import type { TeamDirectory } from '../../../shared/team-directory'
import { useAppStore } from '@/store'
import { notifyWorkbenchError } from './error-feedback'
import { availableTeamProjects, writeTeamProjectRegistrations } from './team-project-registration'

type Confirmed = Awaited<ReturnType<typeof writeTeamProjectRegistrations>>

export function useTeamProjectRegistration(
  directory: TeamDirectory | null,
  currentMemberId: string | null,
  disabled: boolean,
  selectedProjectIds: string[],
  setSaving: (saving: boolean) => void,
  completed: (confirmed: Confirmed, ids: string[]) => void,
  close: () => void
) {
  const repos = useAppStore((state) => state.repos)
  const { projects, setups } = useAppStore(getProjectHostSetupProjectionFromState)
  const manifests = new Map(
    repos.flatMap((repo) => {
      const material = nativeProjectManifest(repo, repos, projects, setups)
      return material ? [[repo.id, material] as const] : []
    })
  )
  const availableProjects =
    directory && currentMemberId
      ? [
          ...availableTeamProjects(directory, currentMemberId, repos),
          ...repos.filter(
            (repo) =>
              getRepoExecutionHostId(repo) === 'local' &&
              manifests.has(repo.id) &&
              !directory.projects.some((entry) => {
                const id = sharedProjectId(entry.repo_id)
                return (
                  id &&
                  entry.source?.member_id === currentMemberId &&
                  entry.source.local_repo_id === repo.id &&
                  localStorage.getItem(`bw.project.local.${id}`) === repo.id &&
                  !localStorage.getItem(`bw.project.activating.${id}`)
                )
              })
          )
        ]
      : []

  const unregisterProject = async (project: TeamDirectory['projects'][number]) => {
    if (!directory || !currentMemberId || disabled) {
      return
    }
    setSaving(true)
    try {
      const result = await changeProjectRegistration(directory, currentMemberId, project, true)
      completed(result, [])
    } catch (cause) {
      notifyWorkbenchError('取消登记未完成', cause, '请刷新团队目录后重试。')
    } finally {
      setSaving(false)
    }
  }

  const registerProjects = async (
    archiveHeads: ReadonlyMap<string, string | null>
  ): Promise<void> => {
    if (disabled || !directory || !currentMemberId) {
      return
    }
    const selected = availableProjects.filter((repo) => selectedProjectIds.includes(repo.id))
    if (
      !selected.length ||
      selected.some((repo) => manifests.has(repo.id) && !archiveHeads.has(repo.id))
    ) {
      return
    }
    setSaving(true)
    try {
      const single = selected.filter((repo) => !manifests.has(repo.id))
      if (single.length) {
        const confirmed = await writeTeamProjectRegistrations(directory, currentMemberId, single)
        completed(confirmed, [])
        for (const repo of single) {
          if (
            repo.projectVisibility !== 'team' &&
            !(await appStoreActions.updateRepo(
              repo.id,
              { projectVisibility: 'team' },
              { hostId: 'local' }
            ))
          ) {
            throw new Error('群目录已保存，但本机项目类型未更新。')
          }
        }
        completed(
          confirmed,
          single.map((repo) => repo.id)
        )
      }
      for (const repo of selected) {
        const manifest = manifests.get(repo.id)
        if (manifest) {
          completed(
            await shareNativeProject(
              directory,
              currentMemberId,
              repo,
              manifest,
              archiveHeads.get(repo.id) ?? null
            ),
            [repo.id]
          )
        }
      }
      close()
    } catch (cause) {
      notifyWorkbenchError(
        '登记项目未完成',
        cause,
        formatTeamCollaborationError(cause, '保留了可重试的项目，请重试。')
      )
    } finally {
      setSaving(false)
    }
  }

  return { manifests, availableProjects, unregisterProject, registerProjects }
}

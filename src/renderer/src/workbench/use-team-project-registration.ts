import type { Repo } from '../../../shared/repository/repo-types'
import { formatTeamCollaborationError } from '../../../shared/team-collaboration-error'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { nativeProjectManifest, sharedProjectId } from '../../../shared/workbench/team-project'
import {
  useNavigableProjectVersions,
  useEmptyFolderSources,
  useProjectAddresses
} from './shared-project-versions'
import { prepareRegistration } from './team-project-sharing'
import { appStoreActions } from '@/store/actions'
import type { TeamDirectory } from '../../../shared/team-directory'
import { useAppStore } from '@/store'
import { notifyWorkbenchError } from './error-feedback'
import { availableTeamProjects, writeTeamProjectRegistrations } from './team-project-registration'
import type { TeamProjectRegistrationOutcome } from './team-settings-save-flow'

type Confirmed = Awaited<ReturnType<typeof writeTeamProjectRegistrations>>

export function useTeamProjectRegistration(
  directory: TeamDirectory | null,
  currentMemberId: string | null,
  disabled: boolean,
  selectedProjectIds: string[],
  setSaving: (saving: boolean) => void,
  completed: (
    confirmed: Confirmed,
    ids: string[],
    options?: { suppressSuccessNotice?: boolean; unregistered?: boolean }
  ) => void,
  close: () => void
) {
  const repos = useAppStore((state) => state.repos)
  const { projects, setups } = useAppStore(getProjectHostSetupProjectionFromState)
  const sources = useNavigableProjectVersions()
  const addresses = useProjectAddresses()
  const aliases = useEmptyFolderSources()
  const names = new Map(sources.map((source) => [source.anchorId ?? source.id, source.charterName]))
  const registeredProjects =
    directory?.projects.map((entry) => {
      const id = sharedProjectId(entry.repo_id)
      const name = id && names.get(addresses.get(id) ?? id)
      return name ? { ...entry, name } : entry
    }) ?? []
  const manifests = new Map(
    repos.flatMap((repo) => {
      const material = nativeProjectManifest(repo, repos, projects, setups)
      return material && !aliases.has(repo.id) ? [[repo.id, material] as const] : []
    })
  )
  const copies = sources.flatMap((source) => {
    if (!source.virtual) {
      return []
    }
    manifests.set(source.virtual.id, {
      schema_version: 1,
      name: source.name,
      repositories: [...source.repositories]
    })
    return [source.virtual]
  })
  const availableProjects =
    directory && currentMemberId
      ? [
          ...availableTeamProjects(directory, currentMemberId, repos),
          ...[...repos, ...copies]
            .filter(
              (repo) =>
                getRepoExecutionHostId(repo) === 'local' &&
                manifests.has(repo.id) &&
                ((repo.kind === 'folder' &&
                  !repo.id.startsWith('shared:') &&
                  repo.projectVisibility !== 'team') ||
                  !directory.projects.some((entry) => {
                    const id = sharedProjectId(entry.repo_id)
                    return id && addresses.get(id) === repo.id
                  }))
            )
            .map((repo) => ({ ...repo, displayName: names.get(repo.id) || repo.displayName }))
        ]
      : []

  const unregisterProject = async (project: TeamDirectory['projects'][number]) => {
    if (!directory || !currentMemberId || disabled) {
      return
    }
    setSaving(true)
    try {
      const result = await writeTeamProjectRegistrations(
        directory,
        currentMemberId,
        [],
        [],
        project
      )
      completed(result, [], { unregistered: true })
    } catch (cause) {
      notifyWorkbenchError('取消登记未完成', cause, '请刷新团队目录后重试。')
    } finally {
      setSaving(false)
    }
  }

  const registerProjects = async (options?: {
    bypassEditedCheck?: boolean
  }): Promise<TeamProjectRegistrationOutcome> => {
    if ((!options?.bypassEditedCheck && disabled) || !directory || !currentMemberId) {
      return { ok: false, registeredIds: [] }
    }
    const selected = availableProjects.filter((repo) => selectedProjectIds.includes(repo.id))
    if (!selected.length) {
      return { ok: false, registeredIds: [] }
    }
    setSaving(true)
    const done: string[] = []
    let confirmed: Confirmed | null = null
    try {
      const single = selected.filter((repo) => !manifests.has(repo.id))
      const prepared = new Map<string, Awaited<ReturnType<typeof prepareRegistration>>>()
      for (const repo of selected) {
        const manifest = manifests.get(repo.id)
        if (manifest) {
          prepared.set(
            repo.id,
            await prepareRegistration(directory, currentMemberId, repo, manifest)
          )
        }
      }
      confirmed = await writeTeamProjectRegistrations(
        directory,
        currentMemberId,
        single,
        [...prepared.values()].map((item) => item.entry)
      )
      for (const repo of selected) {
        await prepared.get(repo.id)?.activate?.()
        if (!repo.id.startsWith('shared:')) {
          await markTeam(repo)
        }
        done.push(repo.id)
      }
      completed(confirmed, done)
      close()
      return { ok: true, confirmed, registeredIds: done }
    } catch (cause) {
      // Only sync partially activated entries without flashing a success notice;
      // if activation/markTeam failed before any item completed, preserve all selections.
      if (confirmed && done.length > 0) {
        completed(confirmed, done, { suppressSuccessNotice: true })
      }
      notifyWorkbenchError(
        '登记项目未完成',
        cause,
        formatTeamCollaborationError(cause, '保留了可重试的项目，请重试。')
      )
      return { ok: false, registeredIds: done }
    } finally {
      setSaving(false)
    }
  }

  return { registeredProjects, manifests, availableProjects, unregisterProject, registerProjects }
}

async function markTeam(repo: Repo) {
  if (
    repo.projectVisibility !== 'team' &&
    !(await appStoreActions.updateRepo(repo.id, { projectVisibility: 'team' }, { hostId: 'local' }))
  ) {
    throw new Error('群目录已保存，但本机项目类型未更新。')
  }
}

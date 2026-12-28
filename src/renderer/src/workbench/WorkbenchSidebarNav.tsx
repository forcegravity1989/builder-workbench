import { ManagedNewVersionDialog } from './NewVersionDialog'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { nativeProjectManifest, projectRepositoryKey } from '../../../shared/workbench/team-project'
import {
  editableProjectId,
  useRefreshWorkspaceVersions,
  useEmptyFolderSources,
  useNavigableProjectVersions,
  projectExecutionRepos
} from './shared-project-versions'
import { SharedVersionNav } from './SharedVersionNav'
import {
  isProjectMaterialRepo,
  projectMaterialRepoId
} from '../../../shared/workbench/project-material'
import { Layers, Plus, CircleHelp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Repo } from '../../../shared/repository/repo-types'
import { projectVersionKey } from './project-remote-key'
import { isWallRowVisible, pairedProjectId } from './workbench-wall-projects'
import { WorkbenchSidebarSectionHeader } from './WorkbenchSidebarSectionHeader'
import { replayWorkbenchGuide } from './WorkbenchScreenGuide'
import React, { useCallback, useMemo, useState } from 'react'
import { useAppStore } from '@/store'
import type { VersionTreeDisplayInput } from './VersionNativeTrees'
import { WorkbenchVersionNav } from './WorkbenchVersionNav'
import { WORKTREE_SIDEBAR_VIRTUAL_ROW_GAP } from '@/components/sidebar/worktree-list/viewport/virtual-rows'
import { clearNavigationVersion, useNavigationVersion } from './version-sidebar-state'
import {
  isWorkbenchBotWorkspace,
  resolveProjectSource,
  workbenchSidebarProjectRepo
} from './project-source-resolution'
import { findRepoForHost, getRepoRowIdentity } from '@/store/repos/repo-host-identity'
import { useCycleView } from './cycle-view-state'
import { useFixedAcceptanceBrowseTarget } from './version-cycle/use-fixed-acceptance-browse-target'
import { useProjectPage } from './project-page-state'
import {
  indexHiddenProjects,
  isRepoHidden,
  withoutHiddenFilterRepoIds
} from '../../../shared/project/catalog/hidden-projects'
import {
  getRepoExecutionHostId,
  getSettingsFocusedExecutionHostId,
  toRuntimeExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'

/**
 * Only the business directory is inserted between native Pinned and native project groups.
 */
export function WorkbenchSidebarVersions({
  visibleWorktrees,
  visibleRepos
}: VersionTreeDisplayInput & { visibleRepos: readonly Repo[] }): React.JSX.Element | null {
  const shared = useNavigableProjectVersions()
  const folderSources = useEmptyFolderSources()
  const page = useProjectPage()
  const cycleView = useCycleView()
  const fixedAcceptance = useFixedAcceptanceBrowseTarget(cycleView)
  const cyclePreference = useMemo(() => {
    const scope =
      fixedAcceptance?.scope ?? (page?.kind === 'cycle' ? page.options.scope : undefined)
    const version =
      fixedAcceptance?.source.version ?? (page?.kind === 'cycle' ? page.options.version : undefined)
    if (!scope || !version) {
      return undefined
    }
    return {
      repoId: scope.repoId,
      hostId: scope.runtimeOwnerEnvironmentId
        ? toRuntimeExecutionHostId(scope.runtimeOwnerEnvironmentId)
        : scope.hostId,
      version
    }
  }, [fixedAcceptance, page])
  const navigationReveal = useNavigationVersion()
  const versionRepo = useAppStore((s) => {
    if (s.activeView === 'terminal' && navigationReveal) {
      return s.repos.find((row) => getRepoRowIdentity(row) === navigationReveal.rowKey) ?? null
    }
    if (page?.kind === 'version-overview' || page?.kind === 'project-overview') {
      return page.options ? findRepoForHost(s.repos, page.options.repoId, page.options) : null
    }
    if (s.activeView === 'artifacts' && cyclePreference) {
      return findRepoForHost(s.repos, cyclePreference.repoId, cyclePreference)
    }
    if (s.activeView === 'tasks' && s.taskPageData.preselectedRepoId) {
      const scope = s.taskPageData.workbenchTaskScope
      const hostId = scope?.runtimeOwnerEnvironmentId
        ? toRuntimeExecutionHostId(scope.runtimeOwnerEnvironmentId)
        : scope?.homeHostId
      const repo = findRepoForHost(s.repos, s.taskPageData.preselectedRepoId, { hostId })
      if (repo) {
        return resolveProjectSource(s, repo)
      }
    }
    if (
      s.activeWorkspaceKey &&
      parseWorkspaceKey(s.activeWorkspaceKey)?.type === 'folder' &&
      !isWorkbenchBotWorkspace(s.activeWorkspaceKey)
    ) {
      return null
    }
    const repo = workbenchSidebarProjectRepo(s)
    return repo && repo.kind !== 'folder' ? resolveProjectSource(s, repo) : null
  })
  const repos = useAppStore((s) => s.repos)
  const defaultHostId = useAppStore((s) => getSettingsFocusedExecutionHostId(s.settings))
  const selectedIds = useAppStore((s) => s.filterRepoIds)
  const filterIds = useMemo(
    () => withoutHiddenFilterRepoIds(selectedIds, indexHiddenProjects(repos, defaultHostId)),
    [selectedIds, repos, defaultHostId]
  )
  const projects = useMemo(() => {
    const byIdentity = new Map<string, Repo>()
    const currentRowKey = versionRepo && getRepoRowIdentity(versionRepo)
    for (const repo of visibleRepos) {
      if (
        repo.kind === 'folder' ||
        isProjectMaterialRepo(repo) ||
        isRepoHidden(repo) ||
        !isWallRowVisible(repo) ||
        (filterIds.length && !filterIds.includes(repo.id))
      ) {
        continue
      }
      const rowKey = getRepoRowIdentity(repo)
      const identity = projectVersionKey(repo) ?? rowKey
      if (!byIdentity.has(identity) || rowKey === currentRowKey) {
        byIdentity.set(identity, repo)
      }
    }
    return byIdentity
  }, [visibleRepos, filterIds, versionRepo])
  const options = useMemo(() => [...projects.values()], [projects])
  const { projects: nativeProjects, setups } = useAppStore(getProjectHostSetupProjectionFromState)
  // A linked repository may have other copies or be hidden by the current filter.
  // Keep its existing catalog, but create new versions only on the owning project.
  const managedKeys = new Set<string>()
  const filteredProjects = new Set<string>()
  const paired = new Set<string>()
  for (const repo of repos) {
    const id = pairedProjectId(repo)
    if (id && (!filterIds.length || filterIds.includes(repo.id))) {
      paired.add(id)
      filteredProjects.add(id)
      filteredProjects.add(editableProjectId(id))
    }
  }
  if (page?.kind === 'project-overview' && page.managed) {
    filteredProjects.add(page.managed.id)
  }
  for (const [anchorId, id] of folderSources) {
    if (filterIds.includes(anchorId)) {
      filteredProjects.add(id)
    }
  }
  for (const project of shared) {
    if (project.anchorId && filterIds.includes(projectMaterialRepoId(project.anchorId))) {
      filteredProjects.add(project.id)
    }
    for (const member of projectExecutionRepos(project, repos)) {
      const key = projectRepositoryKey(member)
      if (key) {
        managedKeys.add(key)
      }
      if (filterIds.includes(member.id)) {
        filteredProjects.add(project.id)
      }
    }
  }
  const folders = visibleRepos.flatMap((repo) => {
    if (
      repo.kind !== 'folder' ||
      repo.projectGroupId ||
      isRepoHidden(repo) ||
      !isWallRowVisible(repo)
    ) {
      return []
    }
    const manifest = nativeProjectManifest(repo, repos, nativeProjects, setups)
    if (!manifest) {
      return []
    }
    for (const key of manifest.repositories) {
      managedKeys.add(key)
    }
    const id = `local:${repo.id}`
    if (folderSources.has(repo.id)) {
      return []
    }
    if (filterIds.length && !filterIds.includes(repo.id) && !filteredProjects.has(id)) {
      return []
    }
    return [{ repo, id, repositories: manifest.repositories }]
  })
  for (const project of shared) {
    if (project.virtual && (!filterIds.length || filteredProjects.has(project.id))) {
      folders.push({
        id: project.id,
        repo: project.virtual,
        repositories: [...project.repositories]
      })
    }
  }
  const workspace = useAppStore((state) => state.activeView === 'terminal')
  const targets = new Set(paired)
  for (const row of shared) {
    if (
      !filterIds.length ||
      filteredProjects.has(row.id) ||
      (row.anchorId && filterIds.includes(row.anchorId))
    ) {
      targets.add(row.id)
    }
  }
  useRefreshWorkspaceVersions(workspace ? JSON.stringify([...targets].sort()) : undefined)
  const singles = options.filter((repo) => {
    const key = projectRepositoryKey(repo)
    return !key || !managedKeys.has(key)
  })
  const allOptions = [...singles, ...folders.map((row) => row.repo)]
  const [creating, setCreating] = useState<string | null>(null)
  const chosen = folders.find((r) => getRepoRowIdentity(r.repo) === creating)
  const selectedKey = versionRepo && projectRepositoryKey(versionRepo)
  const preferred = folders.find(
    (row) =>
      row.id === (page?.kind === 'project-overview' ? page.managed?.id : undefined) ||
      row.repo.id === versionRepo?.id ||
      (selectedKey && row.repositories.includes(selectedKey))
  )
  const current =
    versionRepo && projects.get(projectVersionKey(versionRepo) ?? getRepoRowIdentity(versionRepo))
  const createDefault =
    preferred?.repo ??
    (current && singles.includes(current) ? current : undefined) ??
    filterIds.map((id) => singles.find((repo) => repo.id === id)).find(Boolean) ??
    allOptions[0]
  const versionGuideActive = useAppStore((s) => s.activeContextualTourId === 'workbench-versions')
  const [closed, setClosed] = useState(false)
  const [versionName, setVersionName] = useState('')
  const expandSection = useCallback(() => setClosed(false), [])
  const display = useMemo(() => ({ visibleWorktrees }), [visibleWorktrees])
  const available = shared.filter(
    (row) =>
      (row.plans.length || row.anchorId) &&
      (!filterIds.length ||
        (row.anchorId && filterIds.includes(row.anchorId)) ||
        filteredProjects.has(row.id))
  )
  if (!options.length && !createDefault && !available.length) {
    return null
  }
  const collapsed = closed && !navigationReveal
  return (
    <div
      data-workbench-version-section
      className="group/version-section flex min-w-0 flex-col pt-2"
      style={{ rowGap: WORKTREE_SIDEBAR_VIRTUAL_ROW_GAP }}
    >
      <WorkbenchSidebarSectionHeader
        icon={Layers}
        collapsed={collapsed}
        revealControlsOnWorkspaceHover
        keepControlsVisible={versionGuideActive || creating !== null}
        onToggle={() => {
          if (navigationReveal) {
            clearNavigationVersion()
          }
          setClosed(!collapsed)
        }}
        action={
          <>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="版本工作区帮助"
              onClick={(event) => {
                if (event.detail > 0) {
                  event.currentTarget.blur()
                }
                replayWorkbenchGuide('workbench-versions')
              }}
            >
              <CircleHelp />
            </Button>
            {createDefault && (
              <Button
                size="icon-xs"
                variant="ghost"
                data-contextual-tour-target={
                  navigationReveal?.guide && navigationReveal.version
                    ? undefined
                    : 'workbench-versions-start'
                }
                aria-label="新建版本"
                title="新建版本"
                onClick={(event) => {
                  if (event.detail > 0) {
                    event.currentTarget.blur()
                  }
                  setVersionName('')
                  setCreating(getRepoRowIdentity(createDefault))
                }}
              >
                <Plus />
              </Button>
            )}
          </>
        }
      >
        版本
      </WorkbenchSidebarSectionHeader>
      <div hidden={collapsed} className="pl-2">
        {available.map((project) => (
          <SharedVersionNav
            key={project.id + project.associationKey}
            project={project}
            anchor={repos.find(
              (repo) =>
                repo.kind === 'folder' &&
                getRepoExecutionHostId(repo) === 'local' &&
                (repo.id === project.anchorId || folderSources.get(repo.id) === project.id)
            )}
            display={display}
          />
        ))}
        {chosen && (
          <ManagedNewVersionDialog
            key={chosen.id}
            id={chosen.id}
            repo={chosen.repo}
            selection={{
              projects: allOptions,
              name: versionName,
              setName: setVersionName,
              onSelect: setCreating,
              onClose: () => setCreating(null)
            }}
          />
        )}
        {options.map((repo) => {
          const key = getRepoRowIdentity(repo)
          return (
            <WorkbenchVersionNav
              key={key}
              repo={repo}
              activeProject={repo === (current ?? createDefault)}
              cyclePreference={cyclePreference}
              nativeDisplay={display}
              expandParent={expandSection}
              createDialog={
                creating === key && singles.includes(repo)
                  ? {
                      projects: allOptions,
                      name: versionName,
                      setName: setVersionName,
                      onSelect: setCreating,
                      onClose: () => setCreating(null)
                    }
                  : null
              }
            />
          )
        })}
      </div>
    </div>
  )
}

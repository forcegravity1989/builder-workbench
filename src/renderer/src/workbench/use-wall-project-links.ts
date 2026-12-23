import { useCallback, useState } from 'react'
import type { Repo } from '../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { projectRegistrations, useSharedProjectVersions } from './shared-project-versions'

// Match the same authorized name even while filtering has unmounted a card.
export function useWallNameFilter(query: string) {
  const needle = query.trim().toLocaleLowerCase()
  const names = new Map<string, string>()
  const projects = useSharedProjectVersions()
  for (const project of projects) {
    if (needle) {
      names.set(project.id, project.name.toLocaleLowerCase())
    }
  }
  return (name: string, target?: string | Repo) => {
    if (name.toLocaleLowerCase().includes(needle)) {
      return true
    }
    if (typeof target === 'string') {
      return names.get(target)?.includes(needle) ?? false
    }
    if (target?.kind === 'folder' && getRepoExecutionHostId(target) === 'local') {
      return names.get(`local:${target.id}`)?.includes(needle) ?? false
    }
    return false
  }
}

// Keep only a location hint while a search hides the card. Collapse native rows after fresh verification.
export function useWallProjectLinks(repos: readonly Repo[]) {
  const [byProject, setByProject] = useState<Record<string, { local: boolean; ids: string[] }>>({})
  const updateLinks = useCallback((key: string, ids: string[] | null) => {
    setByProject((previous) => {
      const local = ids === null ? Boolean(previous[key]?.local) : ids.length > 0
      const next = { local, ids: ids ?? [] }
      return JSON.stringify(previous[key]) === JSON.stringify(next)
        ? previous
        : { ...previous, [key]: next }
    })
  }, [])
  const { anchors, byId } = projectRegistrations()
  const anchorFor = (id: string) =>
    repos.find(
      (repo) =>
        repo.id === byId.get(id) &&
        repo.kind === 'folder' &&
        getRepoExecutionHostId(repo) === 'local' &&
        !repo.projectGroupId
    )
  const localAnchors = new Set<string>()
  for (const [key, { ids }] of Object.entries(byProject)) {
    if (key.startsWith('local:') && !anchors.has(key.slice(6))) {
      for (const linked of ids) {
        if (linked !== key.slice(6)) {
          localAnchors.add(linked)
        }
      }
    }
  }
  return { byProject, updateLinks, anchorFor, registeredAnchors: anchors, localAnchors }
}

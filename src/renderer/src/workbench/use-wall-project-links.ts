import { useCallback, useState } from 'react'
import type { Repo } from '../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { projectRegistrations } from './shared-project-versions'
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

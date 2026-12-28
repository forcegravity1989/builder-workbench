import { useEffect, useState, useRef } from 'react'
import { useAppStore } from '@/store'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import {
  nativeProjectManifest,
  type ProjectManifest,
  projectExecutionRepos
} from '../../../shared/workbench/team-project'
import { refreshPublishedVersions, readManagedCopy, virtualAddress } from './managed-project-copy'
import { notifyWorkbenchError } from './error-feedback'
import type { Repo } from '../../../shared/repository/repo-types'
import { decode, type Loaded } from './shared-project-data'
import {
  restoreProjectPreview,
  sharedProjectVersions,
  useSharedProjectVersions,
  rememberProjectAddress,
  useProjectAddresses,
  forgetSharedProjectVersions,
  publishLocalProject
} from './shared-project-versions'

// Team cards can preview a shared project before the first explicit open.
export function useManagedProject(id: string, refresh?: number) {
  const [copy, setRecord] = useState<(Loaded & { virtual?: Repo; localManifest?: string }) | null>(
    null
  )
  const [syncStatus, setSyncStatus] = useState<'pending' | 'failed'>()
  const [settledId, setSettledId] = useState<string>()
  const [retry, setRetry] = useState(0)
  const repos = useAppStore((state) => state.repos)
  const { projects, setups } = useAppStore(getProjectHostSetupProjectionFromState)
  const local = id.startsWith('local:')
  useSharedProjectVersions()
  const preview = sharedProjectVersions(id)?.preview
  const record: (Loaded & { virtual?: Repo }) | null = local ? copy : (preview ?? null)
  const previous = useRef({ id, refresh, retry })
  const anchorId = local ? id.slice(6) : undefined
  const address = virtualAddress(anchorId)
  const folder = repos.find(
    (row) => row.id === anchorId && row.kind === 'folder' && getRepoExecutionHostId(row) === 'local'
  )
  const manifest = folder && nativeProjectManifest(folder, repos, projects, setups)
  const localManifest = local && manifest ? JSON.stringify(manifest) : undefined
  const data =
    record?.project.id === id &&
    (!local || address || (localManifest && copy?.localManifest === localManifest))
      ? record
      : null
  const anchor = folder ?? data?.virtual
  const current = data && local ? manifest || data.manifest : undefined
  const owner = current ? anchorId : undefined
  const localRepos = data ? projectExecutionRepos(data.manifest, repos) : []
  useEffect(() => {
    if (data && owner) {
      publishLocalProject(data, owner, data.virtual)
    }
  }, [data, owner])

  useEffect(() => {
    let active = true
    const last = previous.current
    previous.current = { id, refresh, retry }
    setSyncStatus(refresh !== undefined ? 'pending' : undefined)
    if (!anchorId) {
      const force = last.id === id && (last.refresh !== refresh || last.retry !== retry)
      const request =
        !force && sharedProjectVersions(id)?.preview ? Promise.resolve() : restoreProjectPreview(id)
      void request.then(() => {
        if (active) {
          setSyncStatus(undefined)
          setSettledId(id)
        }
      })
      return () => {
        active = false
      }
    }
    let generation = 0
    const load = async () => {
      const request = ++generation
      try {
        const { record, virtual } = await readManagedCopy(
          anchorId,
          localManifest ? JSON.parse(localManifest) : undefined,
          true
        )
        if (!active || request !== generation) {
          return
        }
        const loaded = decode(record)
        if (address) {
          rememberProjectAddress(address, anchorId)
        }
        setSettledId(undefined)
        setRecord({ ...loaded, virtual, localManifest })
      } catch (cause) {
        if (active && request === generation) {
          if (address) {
            notifyWorkbenchError('无法打开项目资料', cause, '请检查通用区连接后重试。')
          }
          forgetSharedProjectVersions(id)
          setRecord(null)
          setSettledId(id)
        }
      }
    }
    const resume = () => {
      if (document.visibilityState === 'visible') {
        void load()
      }
    }
    document.addEventListener('visibilitychange', resume)
    void load().then(async () => {
      if (refresh === undefined || !active) {
        return
      }
      const updated = await refreshPublishedVersions(anchorId)
      if (active && updated) {
        await load()
      }
      if (active) {
        setSyncStatus(updated === false ? 'failed' : undefined)
      }
    })
    return () => {
      active = false
      document.removeEventListener('visibilitychange', resume)
    }
  }, [id, refresh, retry, localManifest, anchorId, address])

  return {
    data,
    owner,
    current,
    anchor,
    localRepos,
    syncStatus,
    failed: settledId === id && !data,
    retry,
    reload: () => setRetry((n) => n + 1)
  }
}

// The shared manifest is used only to propose an explicit update. Never
// replace local files or block local navigation on a connection failure.
export function useRepositoryUpdate(
  owner: string | undefined,
  current: ProjectManifest | undefined,
  refresh = 0
) {
  const addresses = useProjectAddresses()
  const ids = owner ? Array.from(addresses).filter(([, anchor]) => anchor === owner) : []
  const id = virtualAddress(owner) ?? (ids.length === 1 ? ids[0][0] : undefined)
  const [published, setPublished] = useState<{
    id: string
    revision: string
    repositories: string[]
  } | null>()
  useEffect(() => {
    if (!id || virtualAddress(owner)) {
      return
    }
    let active = true
    let generation = 0
    const load = async () => {
      const token = ++generation
      try {
        const record = await window.api.teamCollaboration.project({ action: 'read', id })
        if (!active || token !== generation) {
          return
        }
        if (record.id !== id || !record.revision || record.validUntil <= Date.now()) {
          setPublished(null)
          return
        }
        const manifest: ProjectManifest = JSON.parse(
          record.files?.['.bw/repositories.json'] ?? 'null'
        )
        if (!Array.isArray(manifest?.repositories)) {
          throw new Error('无法读取共享仓库清单。')
        }
        setPublished({ id, revision: record.revision, repositories: manifest.repositories })
      } catch {
        if (active && token === generation) {
          setPublished(null)
        }
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [id, refresh, owner])
  const update =
    id && current && published?.id === id
      ? {
          id,
          revision: published.revision,
          additions: current.repositories.filter((key) => !published.repositories.includes(key)),
          removals: published.repositories.filter((key) => !current.repositories.includes(key))
        }
      : undefined
  return update
}

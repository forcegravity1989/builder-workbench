import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import {
  nativeProjectManifest,
  type ProjectManifest,
  projectExecutionRepos
} from '../../../shared/workbench/team-project'
import { readManagedCopy, virtualAddress } from './managed-project-copy'
import { notifyWorkbenchError } from './error-feedback'
import type { Repo } from '../../../shared/repository/repo-types'
import { decode, type Loaded } from './shared-project-data'
import {
  managedDisplayName,
  rememberProjectAddress,
  useProjectAddresses,
  forgetSharedProjectVersions,
  publishSharedProjectVersions
} from './shared-project-versions'

// Team cards can preview a shared project before the first explicit open.
export function useManagedProject(id: string, refresh = 0) {
  const [record, setRecord] = useState<(Loaded & { virtual?: Repo }) | null>(null)
  const [failedId, setFailed] = useState<string>()
  const [retry, setRetry] = useState(0)
  const repos = useAppStore((state) => state.repos)
  const { projects, setups } = useAppStore(getProjectHostSetupProjectionFromState)
  const local = id.startsWith('local:')
  const anchorId = local ? id.slice(6) : undefined
  const address = virtualAddress(anchorId)
  const folder = repos.find(
    (row) => row.id === anchorId && row.kind === 'folder' && getRepoExecutionHostId(row) === 'local'
  )
  const manifest = folder && nativeProjectManifest(folder, repos, projects, setups)
  const localManifest = local && manifest ? JSON.stringify(manifest) : undefined
  const data =
    record?.project.id === id &&
    isAuthorized(record) &&
    (!local ||
      address ||
      (localManifest && record.files['.bw/repositories.json'] === localManifest))
      ? record
      : null
  const anchor = folder ?? data?.virtual
  const current = data && local ? data.manifest : undefined
  const owner = current ? anchorId : undefined
  const localRepos = data ? projectExecutionRepos(data.manifest, repos) : []
  useEffect(() => {
    if (!data) {
      return
    }
    publishSharedProjectVersions({
      id,
      name: managedDisplayName(data),
      local,
      anchorId: owner,
      virtual: data.virtual,
      associationKey: data.project.associationKey,
      revision: data.revision,
      validUntil: data.project.validUntil,
      plans: data.plans,
      repositories: data.manifest.repositories
    })
  }, [id, data, owner, local])
  // Refresh can overlap the previous grant. Retire the old data even if its replacement hangs.
  const validUntil = record?.project.id === id ? record.project.validUntil : undefined
  useEffect(() => {
    if (!validUntil || !Number.isFinite(validUntil)) {
      return
    }
    const expire = () => {
      if (Date.now() >= validUntil) {
        setRecord(null)
        setFailed(id)
      }
    }
    const timer = window.setTimeout(expire, Math.max(0, validUntil - Date.now()))
    document.addEventListener('visibilitychange', expire)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', expire)
    }
  }, [id, validUntil])
  useEffect(() => {
    let active = true
    let generation = 0
    let timer: number | undefined
    const clear = () => {
      forgetSharedProjectVersions(id)
      generation++
      setRecord(null)
      setFailed(id)
      window.clearTimeout(timer)
    }
    const load = async () => {
      const request = ++generation
      window.clearTimeout(timer)
      try {
        const copy = anchorId
          ? await readManagedCopy(
              anchorId,
              localManifest ? JSON.parse(localManifest) : undefined,
              true
            )
          : {
              record: await window.api.teamCollaboration.project({ action: 'read', id }),
              virtual: undefined
            }
        const { record, virtual } = copy
        if (!active || request !== generation) {
          return
        }
        const loaded = decode(record)
        if (address && anchorId) {
          rememberProjectAddress(address, anchorId)
        }
        const ttl = record.validUntil - Date.now()
        if (ttl <= 0) {
          throw new Error('项目预览已过期，请刷新后重试。')
        }
        setFailed(undefined)
        setRecord({ ...loaded, virtual })
        if (!local && ttl > 15000) {
          timer = window.setTimeout(() => void load(), ttl - 15000)
        }
      } catch (cause) {
        if (active && request === generation) {
          if (address) {
            notifyWorkbenchError('无法打开项目资料', cause, '请核对项目地址和通用区连接后重试。')
          }
          clear()
        }
      }
    }
    const resume = () => {
      if (document.visibilityState === 'visible') {
        void load()
      }
    }
    document.addEventListener('visibilitychange', resume)
    void load()
    return () => {
      active = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [id, refresh, retry, local, localManifest, anchorId, address])

  return {
    data,
    owner,
    current,
    anchor,
    localRepos,
    failed: failedId === id,
    retry,
    reload: () => setRetry((n) => n + 1)
  }
}

function isAuthorized(record: Loaded) {
  return record.project.validUntil > Date.now()
}

export type RepositoryUpdate = { id: string; revision: string; additions: string[] }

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
          additions: current.repositories.filter((key) => !published.repositories.includes(key))
        }
      : undefined
  return { addressId: id, update, unavailable: !id || published === null }
}

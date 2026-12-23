import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { nativeProjectManifest, projectRepositoryKey } from '../../../shared/workbench/team-project'
import { decode, localRecord, type Loaded } from './shared-project-data'
import {
  managedDisplayName,
  projectRegistrations,
  initialProjectLinks,
  forgetSharedProjectVersions,
  publishSharedProjectVersions
} from './shared-project-versions'

// The wall and full project pages publish the same verified snapshot. The local
// folder is only an ownership candidate until its manifest and W3 grant match.
export function useManagedProject(id: string, refresh = 0) {
  const [record, setRecord] = useState<Loaded | null>(null)
  const [failedId, setFailed] = useState<string>()
  const [linksRevision, bumpLinks] = useState(0)
  const [retry, setRetry] = useState(0)
  const repos = useAppStore((state) => state.repos)
  const { projects, setups } = useAppStore(getProjectHostSetupProjectionFromState)
  const local = id.startsWith('local:')
  const anchorId = local ? id.slice(6) : projectRegistrations().byId.get(id)
  const anchor = repos.find(
    (row) => row.id === anchorId && row.kind === 'folder' && getRepoExecutionHostId(row) === 'local'
  )
  const manifest = anchor && nativeProjectManifest(anchor, repos, projects, setups)
  const localManifest = local && manifest ? JSON.stringify(manifest) : undefined
  const data =
    record?.project.id === id &&
    isAuthorized(record) &&
    (!local || (localManifest && record.files['.bw/repositories.json'] === localManifest))
      ? record
      : null
  const current =
    data?.project.canWrite &&
    manifest &&
    data.manifest.repositories.every((key) => manifest.repositories.includes(key))
      ? manifest
      : undefined
  const owner = current ? anchorId : undefined
  const linked = data
    ? initialProjectLinks(data.project.associationKey, owner, data.manifest.repositories, repos)
    : {}
  const linkedRepos = repos.filter((repo) => {
    const remote = projectRepositoryKey(repo)
    return (
      remote &&
      repo.kind !== 'folder' &&
      getRepoExecutionHostId(repo) === 'local' &&
      linked[remote] === repo.id
    )
  })
  useEffect(() => {
    if (!data) {
      return
    }
    publishSharedProjectVersions({
      id,
      name: managedDisplayName(data),
      local,
      anchorId: owner,
      associationKey: data.project.associationKey,
      revision: data.revision,
      validUntil: data.project.validUntil,
      plans: data.plans,
      repositories: data.manifest.repositories,
      links: initialProjectLinks(
        data.project.associationKey,
        owner,
        data.manifest.repositories,
        repos
      )
    })
  }, [id, data, owner, local, linksRevision, repos, projects, setups])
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
        if (local && !localManifest) {
          throw new Error('请核对本机多仓项目。')
        }
        const record = localManifest
          ? localRecord(
              id.slice(6),
              JSON.parse(localManifest),
              await window.api.teamCollaboration.projectMaterial({
                action: 'peek',
                anchorId: id.slice(6)
              })
            )
          : await window.api.teamCollaboration.project({ action: 'read', id })
        if (!active || request !== generation) {
          return
        }
        const loaded = decode(record)
        const ttl = record.validUntil - Date.now()
        if (ttl <= 0) {
          throw new Error('登录已过期')
        }
        setFailed(undefined)
        setRecord(loaded)
        if (!localManifest && ttl > 15000) {
          timer = window.setTimeout(() => void load(), ttl - 15000)
        }
      } catch {
        if (active && request === generation) {
          clear()
        }
      }
    }
    const unsubscribe = local
      ? undefined
      : window.api.w3Account.onStatusChanged((status) => {
          clear()
          if (status.state === 'signed-in') {
            void load()
          }
        })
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
      unsubscribe?.()
      document.removeEventListener('visibilitychange', resume)
    }
  }, [id, refresh, retry, local, localManifest])

  return {
    data,
    owner,
    current,
    anchor,
    linkedRepos,
    failed: failedId === id,
    reload: () => setRetry((n) => n + 1),
    save: () => bumpLinks((n) => n + 1)
  }
}

function isAuthorized(record: Loaded) {
  return record.project.validUntil > Date.now()
}

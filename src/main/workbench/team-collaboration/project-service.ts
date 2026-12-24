import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { projectMaterialRequest } from './project-material'
import { listProjectIssues } from './project-issues'
import { publishTrackedDocument } from './project-material-sync'
import { MaterialVersion } from '../../../shared/workbench/version-material-common'
import type { ProjectMaterialRequest } from '../../../shared/workbench/project-material'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { deriveGitRemoteIdentity } from '../../../shared/git/remotes/git-remote-identity'
import { runGitProbeOnHost } from '../../workspaces/catalog/repo-git-remote-identity'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { isTrustedBrowserRenderer } from '../../ipc/browser/browser-renderer-trust'
import { ipcMain } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ensureActiveOrcaProfile } from '../../orca-profiles/profile-index-store'
import { nativeShareService } from '../../artifacts/self-hosted-share-runtime'
import { getCurrentW3DisplayName } from '../../ipc/w3-account-ipc'
import { readInstallId } from '../../telemetry/install-id'
import type { Store } from '../../persistence/loading-store/store'
import {
  nativeProjectManifest,
  projectRepositoryKey,
  type PublishedProject
} from '../../../shared/workbench/team-project'

const manifest = lazyZodSchema(() =>
  z.object({
    schema_version: z.literal(1),
    name: z.string().max(128),
    repositories: z.array(z.string().max(512)).min(2).max(100)
  })
)
const requestSchema = lazyZodSchema(() => {
  const write = { id: z.uuidv4(), anchorId: z.string(), manifest }
  const revision = z.string().regex(/^[a-f0-9]{40}$/)
  return z.union([
    z.strictObject({
      action: z.literal('read'),
      id: z.uuidv4(),
      revision: revision.optional()
    }),
    z.strictObject({ ...write, action: z.literal('prepare') }),
    z.strictObject({ ...write, action: z.enum(['activate', 'update']), base: revision.nullable() }),
    z.strictObject({
      ...write,
      action: z.literal('publish'),
      base: revision,
      head: revision,
      path: z.string().min(1).max(512)
    })
  ])
})
const recordSchema = lazyZodSchema(() =>
  z.object({
    id: z.uuidv4(),
    name: z.string(),
    revision: z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .nullable(),
    validUntil: z.number(),
    fileRevisions: z
      .record(
        z.string(),
        z.object({ revision: z.string().regex(/^[a-f0-9]{40}$/), publishedAt: z.string() })
      )
      .optional(),
    publishedAt: z.string().optional(),
    files: z.record(z.string(), z.string()).optional()
  })
)
export async function readPublishedProject(
  store: Store,
  id: string,
  revision?: string,
  syncAnchorId?: string
): Promise<PublishedProject> {
  const profile = ensureActiveOrcaProfile().profile.id
  const projectId = z.uuidv4().parse(id)
  const record = recordSchema.parse(
    await nativeShareService().project({ method: 'GET', id: projectId, revision })
  )
  if (record.id !== id || (revision && record.revision !== revision)) {
    throw new Error('未读回指定的项目资料。')
  }
  if (record.revision) {
    const data = manifest.parse(JSON.parse(record.files?.['.bw/repositories.json'] ?? 'null'))
    if (
      data.repositories.some(
        (key) => !/^[-a-zA-Z0-9.]+(:\d+)?(\/[\p{L}\p{N}_-][\p{L}\p{N}._-]*){2,}$/u.test(key)
      )
    ) {
      throw new Error('项目仓库地址无效。')
    }
    if (syncAnchorId && !revision) {
      if (syncAnchorId.startsWith('shared:')) {
        if (syncAnchorId !== `shared:${id}`) {
          throw new Error('请核对项目地址。')
        }
      } else {
        const { repositories } = await verifiedInventory(store, syncAnchorId)
        if (
          !repositories.every((key) => data.repositories.includes(key)) &&
          !data.repositories.every((key) => repositories.includes(key))
        ) {
          throw new Error('本机仓库与共享项目不匹配，请核对项目地址。')
        }
      }
    }
  }

  if (record.validUntil <= Date.now() || ensureActiveOrcaProfile().profile.id !== profile) {
    throw new Error('当前环境已变化，请刷新项目。')
  }
  return {
    ...record,
    associationKey: createHash('sha256')
      .update(JSON.stringify([profile, id]))
      .digest('hex')
  }
}

function localInventory(
  store: Store,
  anchorId: string,
  observeSource?: (path: string, key: string) => void
) {
  const repos = store.getRepos()
  const anchor = repos.find(
    (repo) => repo.id === anchorId && getRepoExecutionHostId(repo) === 'local'
  )
  return (
    anchor &&
    nativeProjectManifest(
      anchor,
      repos,
      store.getProjects(),
      store.getProjectHostSetups(),
      observeSource
    )
  )
}
async function verifiedInventory(store: Store, anchorId: string) {
  const sources: { path: string; key: string }[] = []
  const current = localInventory(store, anchorId, (path, key) => sources.push({ path, key }))
  if (!current) {
    throw new Error('项目仓库已变化，请重新选择。')
  }
  // Verify the live checkout for path-only and registered members without trusting a renderer path.
  for (let offset = 0; offset < sources.length; offset += 4) {
    await Promise.all(
      sources.slice(offset, offset + 4).map(async ({ path, key }) => {
        const probe = await runGitProbeOnHost(['remote', '-v'], path, 'local').catch(() => null)
        if (
          !probe ||
          projectRepositoryKey({ gitRemoteIdentity: deriveGitRemoteIdentity(probe.stdout) }) !== key
        ) {
          throw new Error('无法核实本机仓库，或远端地址已变化。请重新扫描项目后再登记。')
        }
      })
    )
  }

  return current
}

export function registerTeamProjectHandler(store: Store, runtime: OrcaRuntimeService) {
  ipcMain.handle('teamCollaboration:projectIssues', async (event, input: unknown) => {
    if (!isTrustedBrowserRenderer(event.sender)) {
      throw new Error('请从 Monica 打开任务。')
    }
    const { id, repository, version } = z
      .strictObject({
        id: z.string().max(200),
        repository: z.string().max(512),
        version: MaterialVersion
      })
      .parse(input)
    const shared = id.startsWith('local:shared:') ? id.slice('local:shared:'.length) : id
    const inventory =
      id.startsWith('local:') && id === shared
        ? localInventory(store, id.slice(6))
        : manifest.parse(
            JSON.parse(
              (await readPublishedProject(store, shared)).files?.['.bw/repositories.json'] ?? 'null'
            )
          )
    if (!inventory?.repositories.includes(repository)) {
      throw new Error('该仓库不在项目清单内。')
    }
    return listProjectIssues(repository, version)
  })
  ipcMain.handle(
    'teamCollaboration:projectMaterial',
    async (event, input: ProjectMaterialRequest) => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        throw new Error('请从 Monica 打开项目。')
      }
      return projectMaterialRequest(store, runtime, input, (id, revision) =>
        readPublishedProject(store, id, revision, input.anchorId)
      )
    }
  )
  ipcMain.handle('teamCollaboration:project', (event, input: unknown) => {
    if (!isTrustedBrowserRenderer(event.sender)) {
      throw new Error('请从 Monica 打开团队项目。')
    }
    return teamProjectRequest(store, runtime, input)
  })
}

async function teamProjectRequest(
  store: Store,
  runtime: OrcaRuntimeService,
  input: unknown
): Promise<PublishedProject> {
  const req = requestSchema.parse(input)
  const profile = ensureActiveOrcaProfile().profile.id
  if (req.action === 'read') {
    return readPublishedProject(store, req.id, req.revision)
  }
  const checkProfile = () => {
    if (ensureActiveOrcaProfile().profile.id !== profile) {
      throw new Error('当前环境已变化，请刷新项目。')
    }
  }
  let id = req.id
  const read = async (revision?: string) => {
    checkProfile()
    return readPublishedProject(store, id, revision)
  }
  const key = '.bw/repositories.json'
  const virtual = req.anchorId.startsWith('shared:')
  if (virtual) {
    if (req.anchorId !== `shared:${id}` || req.action === 'update') {
      throw new Error('请从对应项目打开资料，在本机父目录更新仓库清单。')
    }
  } else {
    const current = await verifiedInventory(store, req.anchorId)
    if (
      current.name !== req.manifest.name ||
      JSON.stringify(current.repositories) !== JSON.stringify(req.manifest.repositories)
    ) {
      throw new Error('项目仓库已变化，请重新选择。')
    }
    if (req.action === 'prepare') {
      checkProfile()
      id = z.object({ id: z.uuidv4() }).parse(
        await nativeShareService().project({
          method: 'PUT',
          id,
          body: current
        })
      ).id
    }
  }
  const prepared = await read()
  const current = req.manifest
  if (virtual && (!prepared.revision || prepared.files?.[key] !== JSON.stringify(current))) {
    throw new Error('共享项目的仓库清单已变化，请刷新后核对。')
  }
  if (req.action === 'prepare') {
    return prepared
  }
  const raw = JSON.stringify({ ...current, name: prepared.name })
  async function verifyPublication(revision: string, files: Record<string, string>) {
    const latest = await read()
    if (
      latest.revision !== revision ||
      Object.entries(files).some(([path, value]) => latest.files?.[path] !== value)
    ) {
      throw new Error('项目已变化，未能核对刚才的更新。请刷新后查看。')
    }
    return latest
  }
  async function publish(base: PublishedProject, files: Record<string, string>) {
    checkProfile()
    const author = getCurrentW3DisplayName() || readInstallId(store)
    const body = { base: base.revision, operationId: randomUUID(), files, author }
    const { revision } = z
      .object({ revision: z.string().regex(/^[a-f0-9]{40}$/) })
      .parse(await nativeShareService().project({ method: 'POST', id, body }))
    return verifyPublication(revision, files)
  }
  if (req.action === 'update') {
    if (!prepared.revision || req.base !== prepared.revision) {
      throw new Error('团队项目已更新，请刷新后重试。')
    }
    const before = manifest.parse(JSON.parse(prepared.files?.[key] ?? 'null'))
    if (!before.repositories.every((repo) => current.repositories.includes(repo))) {
      throw new Error('请保留已登记的代码仓库，再添加新仓库。')
    }
    return prepared.files?.[key] === raw ? prepared : publish(prepared, { [key]: raw })
  }
  if (prepared.revision && prepared.files?.[key] !== raw) {
    const old = manifest.parse(JSON.parse(prepared.files?.[key] ?? 'null'))
    if (
      req.action === 'activate' &&
      old.repositories.every((item) => current.repositories.includes(item)) &&
      req.base === prepared.revision
    ) {
      return prepared
    }
    // A member may still be checking out repositories newly added to the team.
    if (!current.repositories.every((item) => old.repositories.includes(item))) {
      throw new Error('请先在项目墙确认更新团队仓库清单。')
    }
  }
  if (req.base !== prepared.revision) {
    throw new Error('正式资料已有更新，请刷新后核对。')
  }
  if (req.action === 'activate') {
    return prepared.revision ? prepared : publish(prepared, { [key]: raw })
  }
  if (req.action !== 'publish' || !prepared.revision) {
    throw new Error('请先选择已保存的本机资料。')
  }
  const snapshot = await projectMaterialRequest(store, runtime, {
    action: 'peek',
    anchorId: req.anchorId
  })
  if (snapshot?.head !== req.head) {
    throw new Error('本机资料已变化，请重新核对。')
  }
  return publishTrackedDocument(snapshot, prepared, req.path, read, publish)
}

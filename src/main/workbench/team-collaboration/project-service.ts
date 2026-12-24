import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { projectMaterialRequest, publishProjectManifest } from './project-material'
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
import type { ProjectRequest } from '../../artifacts/self-hosted-share-client'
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
    repositories: z.array(z.string().max(512)).min(1).max(100)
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
      id: z.uuidv4().optional(),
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
    current: z.string().optional(),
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
export function readPublishedProject(
  store: Store,
  id: string,
  revision?: string,
  syncAnchorId?: string
) {
  return projectRequest(store, { method: 'GET', id: z.uuidv4().parse(id), revision }, syncAnchorId)
}

async function projectRequest(
  store: Store,
  request: ProjectRequest,
  syncAnchorId?: string
): Promise<PublishedProject> {
  const profile = ensureActiveOrcaProfile().profile.id
  const record = recordSchema.parse(await nativeShareService().project(request))
  const { id } = record
  const { revision } = request
  if (
    (request.method !== 'PUT' && id !== request.id) ||
    (revision && record.revision !== revision) ||
    (request.method === 'POST' && record.current !== record.revision)
  ) {
    throw new Error('未读回指定的项目资料。')
  }
  if (record.revision) {
    const data = manifest.parse(JSON.parse(record.files?.['.bw/repositories.json'] ?? 'null'))
    if (
      data.repositories.length < 2 ||
      data.repositories.some(
        (key) => !/^[-a-zA-Z0-9.]+(:\d+)?(\/[\p{L}\p{N}_-][\p{L}\p{N}._-]*){2,}$/u.test(key)
      )
    ) {
      throw new Error('项目仓库地址无效。')
    }
    if (syncAnchorId && !revision) {
      if (syncAnchorId.startsWith('shared:')) {
        if (syncAnchorId !== `shared:${id}`) {
          throw new Error('请在项目墙重新打开该项目。')
        }
      } else if (!registeredProject(store, syncAnchorId, id)) {
        // Older folders without a stored project ID still need an inventory match.
        const { repositories } = await verifiedInventory(store, syncAnchorId)
        if (
          !repositories.every((key) => data.repositories.includes(key)) &&
          !data.repositories.every((key) => repositories.includes(key))
        ) {
          throw new Error('本机仓库与团队项目不匹配，请核对仓库清单。')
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

function localFolder(store: Store, anchorId: string) {
  return store
    .getRepos()
    .find(
      (repo) =>
        repo.id === anchorId && repo.kind === 'folder' && getRepoExecutionHostId(repo) === 'local'
    )
}

function registeredProject(store: Store, anchorId: string, id: string) {
  const registered = localFolder(store, anchorId)?.workbenchProjectId
  if (registered && registered !== id) {
    throw new Error('本机项目登记已变化，请在项目墙重新打开。')
  }
  return registered === id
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
    const { id, repositories, version } = z
      .strictObject({
        id: z.string().max(200),
        repositories: z.union([
          z.literal('all'),
          z.array(z.string().min(1).max(512)).min(1).max(100)
        ]),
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
    if (
      !inventory ||
      (repositories !== 'all' &&
        !repositories.every((repository) => inventory.repositories.includes(repository)))
    ) {
      throw new Error('该仓库不在项目清单内。')
    }
    return listProjectIssues(
      repositories === 'all' ? inventory.repositories : repositories,
      version
    )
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
  if (req.action === 'read') {
    return readPublishedProject(store, req.id, req.revision)
  }
  const profile = ensureActiveOrcaProfile().profile.id
  const result = await writeTeamProject(store, runtime, req, profile)
  // Paired clients see the same published project as the group directory.
  // Never expose a draft or an unactivated project via the folder registration.
  if (
    result.revision &&
    !req.anchorId.startsWith('shared:') &&
    profile === ensureActiveOrcaProfile().profile.id
  ) {
    const folder = localFolder(store, req.anchorId)
    if (folder && folder.workbenchProjectId !== result.id) {
      store.updateRepo(folder, { workbenchProjectId: result.id })
    }
  }
  return result
}

async function writeTeamProject(
  store: Store,
  runtime: OrcaRuntimeService,
  req: Exclude<z.infer<typeof requestSchema>, { action: 'read' }>,
  profile: string
): Promise<PublishedProject> {
  const checkProfile = () => {
    if (ensureActiveOrcaProfile().profile.id !== profile) {
      throw new Error('当前环境已变化，请刷新项目。')
    }
  }
  const key = '.bw/repositories.json'
  const current = req.manifest
  if (
    current.repositories.length < 2 &&
    (req.action === 'update' || !req.id || !registeredProject(store, req.anchorId, req.id))
  ) {
    throw new Error('团队清单至少需要两个代码仓。本机资料仍可正常使用。')
  }
  const checkInventory = (inventory: ReturnType<typeof localInventory>) => {
    if (
      inventory?.name !== current.name ||
      JSON.stringify(inventory.repositories) !== JSON.stringify(current.repositories)
    ) {
      throw new Error('项目仓库已变化，请重新选择。')
    }
  }
  const virtual = req.anchorId.startsWith('shared:')
  if (virtual) {
    if (!req.id || req.anchorId !== `shared:${req.id}` || req.action === 'update') {
      throw new Error('请从对应项目打开资料，在本机父目录更新仓库清单。')
    }
  } else {
    checkInventory(await verifiedInventory(store, req.anchorId))
  }

  checkProfile()
  const prepared =
    !req.id ||
    (req.action === 'prepare' &&
      !virtual &&
      localFolder(store, req.anchorId)?.workbenchProjectId !== req.id)
      ? await projectRequest(store, { method: 'PUT', id: req.id ?? randomUUID(), body: current })
      : await readPublishedProject(store, req.id)
  const { id } = prepared
  const knownProject = virtual || registeredProject(store, req.anchorId, id)
  if (
    virtual &&
    (!prepared.revision ||
      (req.action !== 'publish' && prepared.files?.[key] !== JSON.stringify(current)))
  ) {
    throw new Error('共享项目的仓库清单已变化，请刷新后核对。')
  }
  if (req.action === 'prepare') {
    return prepared
  }
  const raw = JSON.stringify({ ...current, name: prepared.name })
  async function publish(base: PublishedProject, files: Record<string, string>) {
    checkProfile()
    const author = getCurrentW3DisplayName() || readInstallId(store)
    const body = { base: base.revision, operationId: randomUUID(), files, author }
    const latest = await projectRequest(store, { method: 'POST', id, body })
    if (
      !latest.revision ||
      Object.entries(files).some(([path, value]) => latest.files?.[path] !== value)
    ) {
      throw new Error('项目已变化，未能核对刚才的更新。请刷新后查看。')
    }
    return latest
  }
  if (req.action === 'update') {
    if (!prepared.revision || req.base !== prepared.revision) {
      throw new Error('团队项目已更新，请刷新后重试。')
    }
    if (prepared.files?.[key] === raw) {
      return prepared
    }
    return publishProjectManifest(store, req.anchorId, async () => {
      checkProfile()
      registeredProject(store, req.anchorId, id)
      checkInventory(localInventory(store, req.anchorId))
      return publish(prepared, { [key]: raw })
    })
  }
  // A document commit to a known project never carries a replacement manifest.
  if (
    prepared.revision &&
    prepared.files?.[key] !== raw &&
    !(req.action === 'publish' && knownProject)
  ) {
    const old = manifest.parse(JSON.parse(prepared.files?.[key] ?? 'null'))
    // A member may still be checking out repositories newly added to the team.
    if (!current.repositories.every((item) => old.repositories.includes(item))) {
      throw new Error('请先在项目墙确认更新团队仓库清单。')
    }
  }
  if (req.action === 'activate' && req.base !== prepared.revision) {
    throw new Error('正式资料已有更新，请刷新后核对。')
  }
  if (req.action === 'activate') {
    return prepared.revision ? prepared : publish(prepared, { [key]: raw })
  }
  if (req.action !== 'publish') {
    throw new Error('请先选择已保存的本机资料。')
  }
  const snapshot = await projectMaterialRequest(store, runtime, {
    action: 'peek',
    anchorId: req.anchorId
  })
  if (snapshot?.head !== req.head) {
    throw new Error('本机资料已变化，请重新核对。')
  }
  // Resolve all references before exposing the initial manifest. No extra
  // material or private history is included if the selected file is invalid.
  return publishTrackedDocument(
    snapshot,
    prepared,
    req.path,
    (revision) => {
      checkProfile()
      return readPublishedProject(store, id, revision)
    },
    async (base, files) => {
      const active = base.revision ? base : await publish(base, { [key]: raw })
      return publish(active, files)
    }
  )
}

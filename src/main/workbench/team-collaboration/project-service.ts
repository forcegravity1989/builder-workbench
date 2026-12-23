import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { projectMaterialRequest } from './project-material'
import { listProjectIssues } from './project-issues'
import { publishProjectDocuments } from './publish-project-documents'
import { MaterialVersion } from '../../../shared/workbench/version-material-common'
import type { ProjectMaterialRequest } from '../../../shared/workbench/project-material'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { deriveGitRemoteIdentity } from '../../../shared/git/remotes/git-remote-identity'
import { runGitProbeOnHost } from '../../workspaces/catalog/repo-git-remote-identity'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { isTrustedBrowserRenderer } from '../../ipc/browser/browser-renderer-trust'
import { ipcMain, session, type Session } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ensureActiveOrcaProfile } from '../../orca-profiles/profile-index-store'
import { SHARE_SERVER_URL } from '../../artifacts/self-hosted-share-config'
import { readW3LinkSubject } from '../../w3-account/w3-account-link-subject'
import { resolveSignedInW3Partition } from '../../ipc/w3-account-ipc'
import { readFetchResponseJsonWithinLimit } from '../../../shared/network/fetch-response-body'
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
const requestSchema = lazyZodSchema(() =>
  z.union([
    z.strictObject({
      action: z.literal('read'),
      id: z.uuidv4(),
      revision: z
        .string()
        .regex(/^[a-f0-9]{40}$/)
        .optional()
    }),
    z.strictObject({
      action: z.enum(['prepare', 'activate', 'update', 'publish']),
      base: z
        .string()
        .regex(/^[a-f0-9]{40}$/)
        .nullable()
        .optional(),
      head: z
        .string()
        .regex(/^[a-f0-9]{40,64}$/)
        .optional(),
      path: z.string().max(512).optional(),
      id: z.uuidv4(),
      anchorId: z.string(),
      manifest
    })
  ])
)
const recordSchema = lazyZodSchema(() =>
  z.object({
    id: z.uuidv4(),
    name: z.string(),
    revision: z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .nullable(),
    canWrite: z.boolean(),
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
const identities = new WeakMap<Session, Promise<string | undefined>>()
async function currentSubject(owner: Session) {
  const active = identities.get(owner)
  if (active) {
    return active
  }
  const request = readW3LinkSubject(owner, AbortSignal.timeout(9000))
  identities.set(owner, request)
  try {
    return await request
  } finally {
    identities.delete(owner)
  }
}
const loginTasks = new WeakMap<Session, Promise<void>>()
const base = `${SHARE_SERVER_URL}/api`

// The desktop never supplies the service subject. The account header only rejects a stale cookie.
async function connect(owner: Session): Promise<void> {
  const pending = loginTasks.get(owner)
  if (pending) {
    return pending
  }
  const redirect = new URL(`${base}/auth/session`)
  const attempt = (async () => {
    const response = await owner.fetch(
      `${base}/auth/sso/login?redirect=${encodeURIComponent(redirect.pathname)}`,
      {
        credentials: 'include',
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      }
    )
    await response.body?.cancel()
    if (!response.ok || response.url !== redirect.href) {
      throw new Error('请在 Monica 中重新登录 W3 后重试。')
    }
  })()
  loginTasks.set(owner, attempt)
  try {
    await attempt
  } finally {
    loginTasks.delete(owner)
  }
}

function localInventory(store: Store, anchorId: string) {
  const repos = store.getRepos()
  const anchor = repos.find(
    (repo) => repo.id === anchorId && getRepoExecutionHostId(repo) === 'local'
  )
  return (
    anchor &&
    nativeProjectManifest(anchor, repos, store.getProjects(), store.getProjectHostSetups())
  )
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
    const inventory = id.startsWith('local:')
      ? localInventory(store, id.slice(6))
      : manifest.parse(
          JSON.parse(
            (await teamProjectRequest(store, runtime, { action: 'read', id })).files?.[
              '.bw/repositories.json'
            ] ?? 'null'
          )
        )
    if (!inventory?.repositories.includes(repository)) {
      throw new Error('该仓库不在项目清单内。')
    }
    return listProjectIssues(repository, version)
  })
  ipcMain.handle(
    'teamCollaboration:projectMaterial',
    async (event, input: ProjectMaterialRequest, id?: string, base?: string) => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        throw new Error('请从 Monica 打开项目。')
      }
      if (input?.action === 'import' || id) {
        const published = await teamProjectRequest(store, runtime, { action: 'read', id })
        const current = localInventory(store, input.anchorId)
        const formal = manifest.parse(
          JSON.parse(published.files?.['.bw/repositories.json'] ?? 'null')
        )
        if (
          !published.canWrite ||
          !current ||
          published.revision !== base ||
          JSON.stringify(current.repositories) !== JSON.stringify([...formal.repositories].sort())
        ) {
          throw new Error('账号或项目资料有变化，请刷新后核对。')
        }
        return projectMaterialRequest(store, runtime, input, published)
      }
      return projectMaterialRequest(store, runtime, input)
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
  const status = await resolveSignedInW3Partition()
  if ('failure' in status) {
    throw new Error('请先登录 W3，再读取团队项目。')
  }
  const owner = session.fromPartition(status.partition)
  const account = await currentSubject(owner)
  if (!account) {
    throw new Error('无法确认当前 W3 账号，请重新登录。')
  }
  const checkAccount = async () => {
    const signedIn = await resolveSignedInW3Partition()
    if ('failure' in signedIn || signedIn.partition !== status.partition) {
      throw new Error('W3 登录已变化，请刷新项目。')
    }
    const actual = await currentSubject(owner)
    if (actual !== account || ensureActiveOrcaProfile().profile.id !== profile) {
      throw new Error('W3 账号已切换，请刷新项目。')
    }
  }
  const accountName = account
  let id = req.id
  async function call(method: string, body?: unknown, search = '', retry = true): Promise<unknown> {
    if (method !== 'GET') {
      await checkAccount()
    }
    const response = await owner.fetch(`${base}/projects/${id}${search}`, {
      method,
      redirect: 'error',
      cache: 'no-store',
      credentials: 'include',
      signal: AbortSignal.timeout(20000),
      headers: { 'x-monica-account': accountName, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {})
    })
    if (response.status === 401 && retry) {
      await response.body?.cancel()
      await connect(owner)
      await checkAccount()
      return call(method, body, search, false)
    }
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 400) {
        throw new Error('项目服务未接受这份资料。请检查版本、引用和仓库清单，保留原有仓库。')
      }
      if (response.status === 403) {
        throw new Error('请核对 W3 账号，只有创建人可以修改项目。')
      }
      if (response.status === 409) {
        throw new Error('项目资料已更新，刷新后再确认。')
      }
      throw new Error('项目服务暂不可用或项目尚未发布，请稍后重试。')
    }
    return readFetchResponseJsonWithinLimit(response, 18 * 1024 * 1024)
  }
  async function read(search = '') {
    const record = recordSchema.parse(await call('GET', undefined, search))
    if (record.id !== id) {
      throw new Error('项目身份不一致。')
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
    }
    if (record.validUntil <= Date.now()) {
      throw new Error('W3 登录已过期，请重新登录。')
    }
    await checkAccount()
    return {
      ...record,
      associationKey: createHash('sha256')
        .update(JSON.stringify([account, id]))
        .digest('hex')
    }
  }
  if (req.action === 'read') {
    const record = await read(req.revision ? `?revision=${req.revision}` : '')
    if (req.revision && record.revision !== req.revision) {
      throw new Error('未读回指定的项目资料。')
    }
    return record
  }
  const repos = store.getRepos()
  const anchor = repos.find(
    (repo) => repo.id === req.anchorId && getRepoExecutionHostId(repo) === 'local'
  )
  const sources: { path: string; key: string }[] = []
  const current =
    anchor &&
    nativeProjectManifest(
      anchor,
      repos,
      store.getProjects(),
      store.getProjectHostSetups(),
      (path, key) => sources.push({ path, key })
    )
  if (
    !current ||
    current.name !== req.manifest.name ||
    JSON.stringify(current.repositories) !== JSON.stringify(req.manifest.repositories)
  ) {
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
  if (req.action === 'prepare') {
    // A new host may have added repositories before it learns the old address.
    // Recover only a single complete inventory owned by this W3 account.
    id = 'mine'
    const { projects } = z
      .object({
        projects: z.array(
          z.object({ id: z.uuidv4(), repositories: z.array(z.string().max(512)).max(100) })
        )
      })
      .parse(await call('GET'))
    const overlap = projects.filter((item) =>
      item.repositories.some((key) => current.repositories.includes(key))
    )
    const existing = overlap[0]
    if (
      overlap.length > 1 ||
      (existing && !existing.repositories.every((key) => current.repositories.includes(key)))
    ) {
      throw new Error('代码仓与已有项目重叠，请先核对原项目，保留原有仓库。')
    }
    id = existing?.id ?? req.id
    const inventory = createHash('sha256')
      .update(JSON.stringify(current.repositories))
      .digest('hex')
    id = z.object({ id: z.uuidv4() }).parse(await call('PUT', { name: current.name, inventory })).id
  }
  const prepared = await read()
  if (!prepared.canWrite) {
    throw new Error('只有创建人可以登记项目。')
  }
  const key = '.bw/repositories.json'
  const raw = JSON.stringify({ ...current, name: prepared.name })
  if (req.action === 'prepare') {
    return prepared
  }
  async function verifyPublication(revision: string, files: Record<string, string>) {
    const latest = await read()
    if (
      !latest.canWrite ||
      latest.revision !== revision ||
      Object.entries(files).some(([path, value]) => latest.files?.[path] !== value)
    ) {
      throw new Error('项目已变化，未能核对刚才的更新。请刷新后查看。')
    }
    return latest
  }
  async function publish(base: PublishedProject, files: Record<string, string>) {
    const body = { base: base.revision, operationId: randomUUID(), files }
    const stage = req.action === 'activate' && !!req.head
    const { revision } = z
      .object({ revision: z.string().regex(/^[a-f0-9]{40}$/) })
      .parse(await call('POST', stage ? { stage: body } : body))
    if (stage) {
      return { ...base, revision, files: { ...base.files, ...files } }
    }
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
      !req.head &&
      old.repositories.every((item) => current.repositories.includes(item)) &&
      req.base === prepared.revision
    ) {
      return prepared
    }
    throw new Error('请先在项目墙确认更新团队仓库清单。')
  }
  if (req.base !== prepared.revision) {
    throw new Error('正式资料已有更新，请刷新后核对。')
  }
  // A lost activation response or re-registration must never replay local history over main.
  if (req.action === 'activate' && prepared.revision) {
    return prepared
  }
  if (req.action === 'publish' && (!req.head || !req.path || !prepared.revision)) {
    throw new Error('请先选择已确认的版本资料。')
  }
  const snapshot = req.head
    ? await projectMaterialRequest(store, runtime, { action: 'peek', anchorId: req.anchorId })
    : null
  if (req.head && snapshot?.head !== req.head) {
    throw new Error('本机资料已变化，请重新核对。')
  }
  const active = prepared.revision ? prepared : await publish(prepared, { [key]: raw })
  if (!snapshot) {
    return active
  }
  const result = await publishProjectDocuments(
    snapshot,
    active,
    req.action === 'publish' ? req.path : undefined,
    async (revision) => {
      const local = await projectMaterialRequest(store, runtime, {
        action: 'read',
        anchorId: req.anchorId,
        revision
      })
      if (!local) {
        throw new Error('缺少本机归档记录。')
      }
      return local
    },
    (revision) => read(`?revision=${revision}`),
    publish
  )
  if (req.action !== 'activate') {
    return result
  }
  if (!result.revision || !result.files) {
    throw new Error('未能核对首次共享的资料，请重试。')
  }
  await call('POST', { activate: result.revision })
  return verifyPublication(result.revision, result.files)
}

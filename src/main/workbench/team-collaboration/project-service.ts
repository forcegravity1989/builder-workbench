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
      action: z.enum(['prepare', 'activate']),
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

export function registerTeamProjectHandler(store: Store) {
  ipcMain.handle('teamCollaboration:project', (event, input: unknown) => {
    if (!isTrustedBrowserRenderer(event.sender)) {
      throw new Error('请从 Monica 打开团队项目。')
    }
    return teamProjectRequest(store, input)
  })
}

async function teamProjectRequest(store: Store, input: unknown): Promise<PublishedProject> {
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
    const inventory = createHash('sha256')
      .update(JSON.stringify(current.repositories))
      .digest('hex')
    id = z.object({ id: z.uuidv4() }).parse(await call('PUT', { name: current.name, inventory })).id
  }
  const prepared = await read()
  if (!prepared.canWrite) {
    throw new Error('只有创建人可以登记项目。')
  }
  const raw = JSON.stringify({ ...current, name: prepared.name })
  if (prepared.revision && prepared.files?.['.bw/repositories.json'] !== raw) {
    throw new Error('正式项目与本机仓库清单不同，请先核对。')
  }
  if (prepared.revision || req.action === 'prepare') {
    return prepared
  }
  const published = z.object({ revision: z.string() }).parse(
    await call('POST', {
      base: null,
      operationId: randomUUID(),
      files: { '.bw/repositories.json': raw }
    })
  )
  const record = await read()
  if (record.revision !== published.revision || record.files?.['.bw/repositories.json'] !== raw) {
    throw new Error('未能确认项目登记，请刷新重试。')
  }
  return record
}

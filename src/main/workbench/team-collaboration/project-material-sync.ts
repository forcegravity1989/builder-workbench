import {
  PROJECT_METRICS_PATH,
  PROJECT_SNAPSHOT_PATH
} from '../../../shared/workbench/project-material'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Repo } from '../../../shared/repository/repo-types'
import type {
  ProjectMaterialRequest,
  ProjectMaterialSnapshot
} from '../../../shared/workbench/project-material'
import type { PublishedProject } from '../../../shared/workbench/team-project'
import { PROJECT_TOML_REL } from '../../../shared/workbench/project-charter'
import { MILESTONES_PATH } from '../../../shared/workbench/project-milestones'
import {
  archiveMain,
  canFastForwardDraft,
  fastForwardCleanDraft,
  git,
  mainHead,
  materialCommit,
  readMain
} from './project-material-git'
import {
  draftWorkspace,
  readFileDraft,
  saveDraft,
  validateMaterial,
  type ProjectMaterialRuntime
} from './project-material-files'
import { publishProjectDocument } from './publish-project-documents'

const manifestPath = '.bw/repositories.json'
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const changed = () => new Error('通用区已有新内容，请先更新资料，再核对提交。')

// A server commit and its local counterpart can have different planRef IDs.
// Keep the bytes seen on both sides for a three-way merge of this file only.
function tracking(repo: Repo, id: string, path: string) {
  const ref = `refs/monica/base/${digest(JSON.stringify([id, path]))}`
  return {
    async read(): Promise<{ remote: string; local: string } | undefined> {
      const raw = await git(repo.path, ['cat-file', 'blob', ref]).catch(() => '')
      return raw ? JSON.parse(raw) : undefined
    },
    async record(remote: string, local: string) {
      const oid = (
        await git(repo.path, ['hash-object', '-w', '--stdin'], JSON.stringify({ remote, local }))
      ).trim()
      await git(repo.path, ['update-ref', ref, oid])
    }
  }
}

const pending = new Map<string, Promise<unknown>>()
export async function withMaterialQueue<T>(key: string, run: () => Promise<T>) {
  const operation = (pending.get(key) ?? Promise.resolve()).then(run, run)
  pending.set(key, operation)
  try {
    return await operation
  } finally {
    if (pending.get(key) === operation) {
      pending.delete(key)
    }
  }
}

type PublishArgs = Parameters<typeof publishProjectDocument>
export function publishTrackedDocument(
  snapshot: ProjectMaterialSnapshot,
  project: PublishedProject,
  path: string,
  readRemote: PublishArgs[4],
  commit: PublishArgs[5]
) {
  return withMaterialQueue(snapshot.repo.id, async () => {
    if ((await mainHead(snapshot.repo)) !== snapshot.head) {
      throw new Error('本机资料已变化，请重新核对。')
    }
    const readLocal = (revision: string) => readMain(snapshot.repo, revision)
    if (
      path === PROJECT_METRICS_PATH &&
      project.files?.[PROJECT_SNAPSHOT_PATH] &&
      !snapshot.files[PROJECT_SNAPSHOT_PATH]
    ) {
      throw new Error(
        '通用区已有指标快照，请先更新资料。如果已选择保留本机定义，请在配置会话中重新采集快照后提交。'
      )
    }
    const paths =
      path === PROJECT_METRICS_PATH && snapshot.files[PROJECT_SNAPSHOT_PATH]
        ? [path, PROJECT_SNAPSHOT_PATH]
        : [path]
    const published = await publishProjectDocument(
      snapshot,
      project,
      path,
      readLocal,
      readRemote,
      async (server, files) => {
        for (const key of paths) {
          const old = server.files?.[key]
          if (
            old &&
            old !== files[key] &&
            old !== (await tracking(snapshot.repo, project.id, key).read())?.remote
          ) {
            throw changed()
          }
        }
        if ((await mainHead(snapshot.repo)) !== snapshot.head) {
          throw new Error('本机资料已变化，请重新核对。')
        }
        return commit(server, files)
      }
    )
    for (const key of paths) {
      const raw = published.files?.[key]
      if (!raw) {
        throw changed()
      }
      await tracking(snapshot.repo, project.id, key).record(raw, snapshot.files[key])
    }
    return published
  })
}

async function merge(
  repo: Repo,
  path: string,
  local: string | undefined,
  base: string | undefined,
  remote: string,
  draft: boolean
) {
  if (local === undefined || local === base || local === remote) {
    return remote
  }
  if (base === undefined) {
    return null
  }
  const dir = await mkdtemp(join(repo.path, '.git', 'merge-'))
  try {
    const paths = ['local', 'base', 'incoming'].map((name) => join(dir, name))
    await Promise.all([local, base, remote].map((raw, i) => writeFile(paths[i], raw)))
    const result = await git(repo.path, ['merge-file', '-p', ...paths])
    validateMaterial(path, result, draft)
    return result
  } catch {
    return null
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function scopeFor(anchorId: string, path: string): ProjectMaterialRequest {
  const common = { anchorId, action: 'save' as const }
  if (path === PROJECT_SNAPSHOT_PATH) {
    return { ...common, workflow: 'snapshot' }
  }
  if (path === PROJECT_METRICS_PATH) {
    return { ...common, workflow: 'metrics' }
  }
  if (path === PROJECT_TOML_REL) {
    return { ...common, workflow: 'charter' }
  }
  if (path === MILESTONES_PATH) {
    return { ...common, workflow: 'milestones' }
  }
  const [, , version, file] = path.split('/')
  return { ...common, version, workflow: file === 'data.json' ? 'plan' : 'acceptance' }
}

async function cacheHistory(
  repo: Repo,
  project: PublishedProject,
  read: (revision: string) => Promise<PublishedProject>
) {
  const queue = Object.entries(project.files ?? {})
  const seen = new Set<string>()
  for (const [path, raw] of queue) {
    if (!path.startsWith('.bw/planning/')) {
      continue
    }
    const document = JSON.parse(raw)
    const plan = path.endsWith('/acceptance.json')
    const ref = plan ? document.planRef : document.summary?.progressSource
    if (!ref) {
      continue
    }
    const file = `.bw/planning/${ref.version}/${plan ? 'data' : 'acceptance'}.json`
    const revision = ref.sourceCommit
    if (!/^[a-f0-9]{40}$/.test(revision)) {
      throw changed()
    }
    if (seen.has(revision)) {
      continue
    }
    seen.add(revision)
    const target = `refs/monica/history/${revision}`
    if (await git(repo.path, ['rev-parse', '--verify', '--quiet', target]).catch(() => '')) {
      const cached = (await readMain(repo, revision)).files[file]
      if (!cached || `sha256:${digest(cached)}` !== ref.revision) {
        throw changed()
      }
      queue.push([file, cached])
      continue
    }
    const source = project.files?.[file]
    const current =
      source && `sha256:${digest(source)}` === ref.revision
        ? source
        : (await read(revision)).files?.[file]
    if (!current || `sha256:${digest(current)}` !== ref.revision) {
      throw changed()
    }
    validateMaterial(file, current)
    queue.push([file, current])
    const commit = await materialCommit(repo, null, { [file]: current }, '保存引用的历史资料')
    await git(repo.path, ['update-ref', target, commit])
  }
}

// Plan and acceptance share a refresh boundary even when only one has been published.
async function prepareVersion(
  runtime: ProjectMaterialRuntime,
  anchorId: string,
  { repo, files, head }: ProjectMaterialSnapshot,
  projectId: string,
  incoming: NonNullable<PublishedProject['files']>,
  version: string,
  listing: ReturnType<ProjectMaterialRuntime['listManagedWorktrees']>
) {
  const updates: Record<string, string> = {}
  const records: (() => Promise<void>)[] = []
  const roots: string[] = []
  const drafts: { path: string; previous: string | undefined; changed: boolean }[] = []
  for (const name of ['data', 'acceptance']) {
    const path = `.bw/planning/${version}/${name}.json`
    const remote = incoming[path]
    const local = files[path]
    const track = tracking(repo, projectId, path)
    const base = remote === undefined ? undefined : await track.read()
    if (local !== remote && local !== base?.local) {
      return
    }
    drafts.push({ path, previous: base?.local, changed: remote !== base?.remote })
    if (remote !== undefined && remote !== base?.remote) {
      if (local !== remote) {
        updates[path] = remote
      }
      records.push(() => track.record(remote, remote))
    }
  }
  if (!records.length) {
    return
  }
  for (const { path, previous, changed } of drafts) {
    const local = files[path]
    const remote = incoming[path]
    const scope = scopeFor(anchorId, path)
    try {
      const workspace = await draftWorkspace(runtime, repo, scope, listing)
      if (workspace) {
        const raw = (await readFileDraft(workspace.root, scope))?.raw
        // Main may already have advanced before a draft fast-forward was interrupted.
        const retry = local === remote && changed && raw === previous
        if ((raw !== local && !retry) || !(await canFastForwardDraft(workspace.root, head))) {
          return
        }
        roots.push(workspace.root)
      }
    } catch {
      // An inaccessible draft blocks only this version.
      return
    }
  }
  return {
    updates,
    async finish(next: string) {
      for (const root of roots) {
        if (!(await fastForwardCleanDraft(root, next).catch(() => false))) {
          return
        }
      }
      for (const record of records) {
        await record()
      }
    }
  }
}

export async function syncPublishedProject(
  runtime: ProjectMaterialRuntime,
  request: ProjectMaterialRequest,
  snapshot: ProjectMaterialSnapshot,
  project: PublishedProject,
  read: (revision: string) => Promise<PublishedProject>,
  check: () => void
): Promise<ProjectMaterialSnapshot> {
  const { repo, head, files } = snapshot
  const incoming = project.files
  const revision = project.revision
  if (!incoming?.[manifestPath] || !revision || project.id !== request.projectId) {
    throw changed()
  }
  if (request.keepLocalAt && (revision !== request.keepLocalAt || head !== request.expectedHead)) {
    throw changed()
  }
  if (request.versionsOnly && !files[manifestPath]) {
    return snapshot
  }
  const updates: Record<string, string> = {}
  const conflicts: string[] = []
  const apply: ((next: string) => Promise<void>)[] = []
  const metricWrites: typeof apply = []
  const records: typeof apply = []
  const metricPaths = new Set([PROJECT_METRICS_PATH, PROJECT_SNAPSHOT_PATH])
  let metricsConflict = false
  let metricsChanged = false

  const versions = new Set<string>()
  let listing: ReturnType<ProjectMaterialRuntime['listManagedWorktrees']> | undefined
  let bytes = 0
  for (const [path, remote] of Object.entries(incoming)) {
    bytes += Buffer.byteLength(remote)
    if (bytes > 16 * 1024 * 1024) {
      throw new Error('项目资料超过大小限制。')
    }
    if (request.versionsOnly && !path.startsWith('.bw/planning/')) {
      continue
    }
    if (path === manifestPath) {
      if (remote !== files[path]) {
        updates[path] = remote
      }
      continue
    }
    validateMaterial(path, remote)
    if (request.versionsOnly) {
      versions.add(path.split('/')[2])
      continue
    }
    const track = tracking(repo, project.id, path)
    const base = await track.read()
    const metric = metricPaths.has(path)
    if (remote === base?.remote && !metric) {
      continue
    }
    const local = files[path]
    const scope = scopeFor(request.anchorId, path)
    listing ??= runtime.listManagedWorktrees(`id:${repo.id}`, 10000)
    const workspace = await draftWorkspace(runtime, repo, scope, listing)
    const draft = workspace && (await readFileDraft(workspace.root, scope))
    if (
      metric &&
      [local, draft?.raw].some(
        (value) => value !== undefined && value !== remote && value !== base?.local
      )
    ) {
      metricsConflict = true
    }
    if (remote === base?.remote) {
      continue
    }
    if (metric) {
      metricsChanged = true
    }
    const formal = await merge(repo, path, local, base?.local, remote, false)
    // The working copy branches from the local archive, not the last team revision.
    let working = formal
    if (formal !== null && draft && draft.raw !== local) {
      working =
        formal === local ? draft.raw : await merge(repo, path, draft.raw, local, formal, true)
    }
    if (formal === null || working === null) {
      conflicts.push(path)
    } else {
      if (formal !== local) {
        updates[path] = formal
      }
      if ((draft && draft.raw !== working) || (!draft && workspace)) {
        const writes = metric ? metricWrites : apply
        writes.push(async (next) => {
          await saveDraft(
            runtime,
            repo,
            { ...scope, expectedRevision: draft?.revision ?? null },
            working,
            async () => {
              check()
              if ((await mainHead(repo)) !== next) {
                throw changed()
              }
            }
          )
        })
      }
    }
    records.push(() => track.record(remote, remote))
  }
  if (metricsConflict && metricsChanged) {
    for (const path of metricPaths) {
      delete updates[path]
      if (incoming[path] && !conflicts.includes(path)) {
        conflicts.push(path)
      }
    }
  } else {
    apply.push(...metricWrites)
  }
  check()
  if (conflicts.length && !request.keepLocalAt) {
    return { ...snapshot, conflicts: { paths: conflicts, revision } }
  }
  for (const version of versions) {
    listing ??= runtime.listManagedWorktrees(`id:${repo.id}`, 10000)
    await listing
    const prepared = await prepareVersion(
      runtime,
      request.anchorId,
      snapshot,
      project.id,
      incoming,
      version,
      listing
    )
    if (prepared) {
      Object.assign(updates, prepared.updates)
      records.push(prepared.finish)
    }
  }
  check()
  if (request.versionsOnly && !records.length) {
    return snapshot
  }
  await cacheHistory(repo, project, read)
  check()
  const result = Object.keys(updates).length
    ? await archiveMain(repo, head, updates, '更新通用区资料', async () => check())
    : snapshot
  for (const update of [...apply, ...records]) {
    await update(result.head)
  }
  check()

  return result
}

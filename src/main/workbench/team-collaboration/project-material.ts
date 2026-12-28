import { readMilestoneSnapshot, readMilestoneWorktrees } from '../milestone-snapshot'
import { validateMilestoneSubmission } from '../milestone-submit-validation'
import type { PublishedProject } from '../../../shared/workbench/team-project'
import {
  sharedProjectId,
  projectPrefix,
  hasProjectMaterials
} from '../../../shared/workbench/team-project'
import { withMaterialQueue, syncPublishedProject } from './project-material-sync'
import { z } from 'zod'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  projectMaterialRepoId,
  PROJECT_METRICS_PATH,
  PROJECT_SNAPSHOT_PATH
} from '../../../shared/workbench/project-material'
import type {
  ProjectMaterialRequest,
  ProjectMaterialSnapshot
} from '../../../shared/workbench/project-material'
import {
  MaterialRevision,
  MaterialVersion
} from '../../../shared/workbench/version-material-common'
import { ensureActiveOrcaProfile } from '../../orca-profiles/profile-index-store'
import type { Store } from '../../persistence/loading-store/store'
import { versionMaterialExecutor } from '../version-material-runtime'
import {
  MILESTONES_PATH,
  milestoneWorkingDraft,
  MilestoneWorkingMaterialSchema
} from '../../../shared/workbench/project-milestones'
import { nativeVersionWorkspacePrepare } from '../version-workspace-prepare'
import {
  draftWorkspace,
  materialLimit,
  readDraft,
  saveDraft,
  selectedFile,
  validateMaterial,
  type ProjectMaterialRuntime
} from './project-material-files'
import {
  archiveMain,
  fastForwardCleanDraft,
  mainHead,
  materialRepository,
  readMain
} from './project-material-git'

const requestSchema = lazyZodSchema(() => {
  const commit = z.string().regex(/^[a-f0-9]{40}$/)
  return z.strictObject({
    anchorId: z.string().min(1).max(512),
    action: z.enum(['peek', 'ensure', 'read', 'prepare', 'save', 'archive', 'sync']),
    versionsOnly: z.boolean().optional(),
    projectId: z.string().uuid().optional(),
    keepLocalAt: commit.optional(),
    workflow: z.enum(['plan', 'acceptance', 'charter', 'milestones', 'metrics']).optional(),
    version: MaterialVersion.optional(),
    revision: commit.optional(),
    expectedHead: commit.optional(),
    expectedRevision: MaterialRevision.nullable().optional(),
    raw: z.string().max(materialLimit).optional()
  })
})

function resolveAnchor(store: Store, anchorId: string) {
  if (anchorId.startsWith('shared:')) {
    const projectId = sharedProjectId(projectPrefix + anchorId.slice(7))
    return projectId
      ? { projectId, anchor: { id: anchorId, path: '', displayName: '团队项目' } }
      : null
  }
  const anchor = store
    .getRepos()
    .find(
      (row) =>
        row.id === anchorId && row.kind === 'folder' && getRepoExecutionHostId(row) === 'local'
    )
  const setup = store
    .getProjectHostSetups()
    .find((row) => row.repoId === anchorId && row.hostId === 'local')
  const project = setup && store.getProjects().find((row) => row.id === setup.projectId)
  const members = project?.members?.filter((row) => row.kind === 'git')
  if (
    !anchor ||
    !project ||
    !members?.length ||
    (members.length < 2 && !hasProjectMaterials(anchor, store.getRepos()))
  ) {
    return null
  }
  return { anchor, projectId: project.id }
}

function materialOwnerCheck(
  store: Store,
  anchorId: string,
  owner: NonNullable<ReturnType<typeof resolveAnchor>>,
  profileId: string
) {
  return () => {
    const current = resolveAnchor(store, anchorId)
    if (
      ensureActiveOrcaProfile().profile.id !== profileId ||
      current?.projectId !== owner.projectId ||
      current.anchor.path !== owner.anchor.path
    ) {
      throw new Error('项目或登录身份已变化，请刷新后重试。')
    }
  }
}

// Serialize with pulls and refresh just the manifest in an existing copy.
export function publishProjectManifest(
  store: Store,
  anchorId: string,
  publish: () => Promise<PublishedProject>
) {
  const profile = ensureActiveOrcaProfile()
  const owner = resolveAnchor(store, anchorId)
  if (!owner) {
    throw new Error('请先选择本机多仓项目。')
  }
  const check = materialOwnerCheck(store, anchorId, owner, profile.profile.id)
  return withMaterialQueue(projectMaterialRepoId(anchorId), async () => {
    check()
    const repo = await materialRepository(
      store,
      owner.anchor,
      profile.profileDirectory,
      true,
      check
    )
    const snapshot = repo && (await readMain(repo))
    check()
    const result = await publish()
    const key = '.bw/repositories.json'
    const raw = result.files?.[key]
    if (repo && snapshot?.files[key] && raw && snapshot.files[key] !== raw) {
      try {
        await archiveMain(repo, snapshot.head, { [key]: raw }, '更新仓库清单', async () => check())
      } catch (cause) {
        throw new Error('团队仓库清单已提交，本机清单未同步。请在项目中更新资料。', { cause })
      }
    }
    return result
  })
}

export async function projectMaterialRequest(
  store: Store,
  runtime: ProjectMaterialRuntime,
  input: unknown,
  readRemote?: (id: string, revision?: string) => Promise<PublishedProject>
): Promise<ProjectMaterialSnapshot | null> {
  const request: ProjectMaterialRequest = requestSchema.parse(input)
  const profile = ensureActiveOrcaProfile()
  const { anchorId, action } = request
  const owner = resolveAnchor(store, anchorId)
  if (!owner && action === 'peek') {
    return null
  }
  if (!owner) {
    throw new Error('请先选择本机多仓项目。')
  }

  const check = materialOwnerCheck(store, anchorId, owner, profile.profile.id)
  const run = async () => {
    check()
    if (request.revision && action !== 'read') {
      throw new Error('历史修订只能读取。')
    }
    if (
      action === 'sync' &&
      (!request.projectId ||
        !readRemote ||
        (anchorId.startsWith('shared:') && owner.projectId !== request.projectId))
    ) {
      throw new Error('请在项目墙重新打开该项目。')
    }
    const remote =
      action === 'sync' && request.projectId && readRemote
        ? await readRemote(request.projectId)
        : null
    check()
    const repo = await materialRepository(
      store,
      remote && anchorId.startsWith('shared:')
        ? { ...owner.anchor, displayName: remote.name }
        : owner.anchor,
      profile.profileDirectory,
      action === 'peek' || (action === 'sync' && !!request.versionsOnly),
      check
    )
    if (!repo) {
      return null
    }
    const snapshot = await readMain(repo, request.revision)
    check()
    if (remote && readRemote) {
      return syncPublishedProject(
        runtime,
        request,
        snapshot,
        remote,
        (revision) => readRemote(remote.id, revision),
        check
      )
    }
    if (
      (action === 'peek' && request.workflow !== 'milestones') ||
      action === 'ensure' ||
      request.revision
    ) {
      return snapshot
    }
    const schedule = async (draft?: string) => {
      const { started } = await readMilestoneWorktrees(runtime, repo.id)
      const working = draft
        ? MilestoneWorkingMaterialSchema.parse(JSON.parse(draft)).versionPlans
        : undefined
      const formal = await readMilestoneSnapshot(repo.path, snapshot.head, {}, started, {
        files: snapshot.files,
        working
      })
      return { formal, started }
    }
    if (action === 'save' || action === 'archive') {
      if (snapshot.head !== request.expectedHead) {
        throw new Error('资料主干已更新，请刷新后核对。')
      }
      const save = (head: string, raw: string) =>
        saveDraft(runtime, repo, request, raw, async () => {
          if ((await mainHead(repo)) !== head) {
            throw new Error('资料主干已变化，请刷新后重试。')
          }
          check()
        })
      if (action === 'save') {
        if (!request.raw) {
          throw new Error('请先填写资料。')
        }
        return { ...snapshot, draft: await save(snapshot.head, request.raw) }
      }
      const readSnapshot = () =>
        request.workflow === 'metrics'
          ? readDraft(runtime, repo, { ...request, workflow: 'snapshot' })
          : undefined
      const readings = await readSnapshot()
      const verifyDraft = async () => {
        const draft = await readDraft(runtime, repo, request)
        if (
          (draft?.revision ?? null) !== request.expectedRevision ||
          (await readSnapshot())?.revision !== readings?.revision
        ) {
          throw new Error('工作稿已变化，请重新核对后归档。')
        }
        return draft
      }
      const { path } = selectedFile(request)
      const draft = await verifyDraft()
      const raw = request.raw ?? draft?.raw
      if (!raw) {
        throw new Error('尚无可归档的资料。')
      }
      validateMaterial(path, raw)
      if (request.workflow === 'milestones') {
        const { formal, started } = await schedule(draft?.raw)
        const next = milestoneWorkingDraft(
          { revision: null, material: JSON.parse(raw) },
          formal.snapshot
        )
        if (validateMilestoneSubmission(formal, formal, next, started, []).size) {
          throw new Error('版本身份已变化，请重新核对里程碑后提交。')
        }
      }
      const updates = { [path]: raw }
      if (
        path === PROJECT_METRICS_PATH &&
        snapshot.files[PROJECT_SNAPSHOT_PATH] &&
        snapshot.files[path] !== raw &&
        (!readings || readings.raw === snapshot.files[PROJECT_SNAPSHOT_PATH])
      ) {
        throw new Error('指标定义已修改，请在配置会话中重新采集快照后提交。')
      }
      if (readings) {
        validateMaterial(PROJECT_SNAPSHOT_PATH, readings.raw)
        updates[PROJECT_SNAPSHOT_PATH] = readings.raw
      }
      const result: ProjectMaterialSnapshot = Object.keys(updates).some(
        (key) => snapshot.files[key] !== updates[key]
      )
        ? await archiveMain(repo, snapshot.head, updates, `归档 ${path}`, async () => {
            await verifyDraft()
            check()
          })
        : snapshot
      try {
        result.draft = await save(result.head, result.files[path])
      } catch {
        check()
        result.warning = '已归档，但未能安全同步工作稿。请重新打开工作区核对。'
        result.draft = await readDraft(runtime, repo, request).catch(() => undefined)
      }
      check()
      return result
    }
    const result: ProjectMaterialSnapshot = snapshot
    if (action === 'prepare' && request.workflow !== 'metrics') {
      const { version, workflow } = request
      const project = workflow === 'charter' || workflow === 'milestones'
      const selected: ProjectMaterialRequest[] = project
        ? [request]
        : [
            { ...request, workflow: 'plan' },
            { ...request, workflow: 'acceptance' }
          ]
      for (const target of selected) {
        const workspace = await draftWorkspace(runtime, repo, target)
        if (workspace) {
          check()
          await fastForwardCleanDraft(workspace.root, snapshot.head)
        }
      }
      check()
      const scope = { repoId: repo.id, hostId: 'local' }
      if (project) {
        const { worktree } = await runtime.ensureWorkbenchFixedWorkspace({
          ...scope,
          kind: 'project',
          setupDecision: 'skip'
        })
        result.projectWorktreeId = worktree.id
      } else if (version) {
        const executor = versionMaterialExecutor(async (_root, name) => {
          const draft = await readDraft(runtime, repo, {
            action: 'read',
            anchorId,
            workflow: 'milestones'
          })
          check()
          const raw = draft?.raw ?? snapshot.files[MILESTONES_PATH]
          if (raw === undefined) {
            return undefined
          }
          const { versionPlans = [] } = MilestoneWorkingMaterialSchema.parse(JSON.parse(raw))
          const matches = versionPlans.filter(
            (row) => row.version.toLowerCase() === name.toLowerCase()
          )
          if (matches.length > 1) {
            throw new Error('里程碑存在重复的版本名称，请核对排期。')
          }
          const scheduled = matches[0]
          if (scheduled && scheduled.version !== name) {
            throw new Error(`里程碑已登记 ${scheduled.version}，请沿用实际版本名称`)
          }
          return scheduled
        })
        result.prepared = await nativeVersionWorkspacePrepare(runtime, executor).prepare({
          ...scope,
          version
        })
      }
    }
    if (request.workflow) {
      result.draft = await readDraft(runtime, repo, request)
    }
    if ((action === 'prepare' || action === 'peek') && request.workflow === 'milestones') {
      result.milestoneSchedule = (await schedule(result.draft?.raw)).formal.snapshot
    }
    check()
    return result
  }
  return withMaterialQueue(projectMaterialRepoId(anchorId), run)
}

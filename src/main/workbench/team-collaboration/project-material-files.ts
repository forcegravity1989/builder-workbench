import { MetricSnapshotFileSchema } from '../../../shared/workbench/metrics-snapshot'
import { lstat, readFile } from 'node:fs/promises'
import { withMaterialDocumentLock } from '../version-document-store'
import { getWorktreeExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  CHARTER_BRANCH,
  PROJECT_TOML_REL,
  parseProjectToml
} from '../../../shared/workbench/project-charter'
import { decodeMetricDefinitions } from '../metrics/definitions'
import {
  PROJECT_METRICS_PATH,
  PROJECT_SNAPSHOT_PATH,
  type ProjectMaterialRequest
} from '../../../shared/workbench/project-material'
import {
  MILESTONES_PATH,
  MilestoneMaterialSchema,
  MilestoneWorkingMaterialSchema
} from '../../../shared/workbench/project-milestones'
import { normalizeStoredWorkbenchVersionBinding } from '../../../shared/workbench/version-binding'
import { validatePlanningVersion } from '../../../shared/workbench/version-document'
import {
  AcceptanceMaterialSchema,
  PlanningMaterialSchema
} from '../../../shared/workbench/version-material'
import { versionFlowBranch } from '../../../shared/workbench/version-workspace-prepare'
import { assertTreeGitIdentity } from '../version-material-workspace'
import {
  durableWriteTempPath,
  writeFileDurableIfCurrent
} from '../../filesystem/durable-file-write'
import {
  isMissingFile,
  isProjectDocumentPath,
  resolveProjectDocumentPath,
  resolveVersionDocumentPath
} from '../version-document-path'
import { historySnapshotRevision, planningMaterialGitPath } from '../version-history-snapshot'
import type { nativeVersionWorkspacePrepare } from '../version-workspace-prepare'

export type ProjectMaterialRuntime = Parameters<typeof nativeVersionWorkspacePrepare>[0]
export const materialLimit = 2 * 1024 * 1024
const versionFile = /^\.bw\/planning\/([^/]+)\/(data|acceptance)\.json$/

export function isMaterialPath(path: string) {
  return isProjectDocumentPath(path) || versionFile.test(path)
}

export function validateMaterial(path: string, raw: string, draft = false) {
  if (typeof raw !== 'string' || !raw.trim() || Buffer.byteLength(raw) > materialLimit) {
    throw new Error('资料为空或超过大小限制。')
  }
  if (path === PROJECT_SNAPSHOT_PATH) {
    MetricSnapshotFileSchema.parse(JSON.parse(raw))
    return
  }
  if (path === PROJECT_METRICS_PATH) {
    const { problems, definitions } = decodeMetricDefinitions(raw, '0'.repeat(40))
    if (problems.length || !definitions.length) {
      throw new Error(problems[0]?.message ?? '请先配置项目指标。')
    }
    return
  }
  if (path === PROJECT_TOML_REL) {
    parseProjectToml(raw)
    return
  }
  if (path === MILESTONES_PATH) {
    const schema = draft ? MilestoneWorkingMaterialSchema : MilestoneMaterialSchema
    schema.parse(JSON.parse(raw))
    return
  }
  const match = versionFile.exec(path)
  if (!match) {
    throw new Error('无法识别项目资料。')
  }
  const [, version, name] = match
  validatePlanningVersion(version)
  const data = JSON.parse(raw)
  if (name === 'data') {
    if (PlanningMaterialSchema.parse(data).version !== version) {
      throw new Error('版本与计划不一致。')
    }
  } else {
    const document = AcceptanceMaterialSchema.parse(data)
    if (document.version !== version || (!draft && document.planRef.kind !== 'committed')) {
      throw new Error('请先核对验收引用的正式版本计划。')
    }
  }
}

export function selectedFile({ version, workflow }: ProjectMaterialRequest) {
  if (workflow === 'metrics' || workflow === 'snapshot') {
    return {
      path: workflow === 'metrics' ? PROJECT_METRICS_PATH : PROJECT_SNAPSHOT_PATH,
      branch: 'bw/metrics-refresh'
    }
  }
  if (workflow === 'charter' || workflow === 'milestones') {
    if (version) {
      throw new Error('项目资料不按版本区分。')
    }
    return {
      path: workflow === 'charter' ? PROJECT_TOML_REL : MILESTONES_PATH,
      branch: CHARTER_BRANCH
    }
  }
  if (!version || !workflow) {
    throw new Error('请先选择版本和资料类型。')
  }
  const branch = versionFlowBranch(version, workflow)
  if (!branch) {
    throw new Error('版本名无法组成工作区分支。')
  }
  return { path: planningMaterialGitPath(version, workflow), branch }
}

export async function draftWorkspace(
  runtime: ProjectMaterialRuntime,
  repo: Repo,
  request: ProjectMaterialRequest,
  listing?: ReturnType<ProjectMaterialRuntime['listManagedWorktrees']>
) {
  const { branch } = selectedFile(request)
  const { worktrees } = await (listing ?? runtime.listManagedWorktrees(`id:${repo.id}`, 10000))
  const matches = worktrees.filter((tree) => {
    if (
      tree.repoId !== repo.id ||
      tree.isMainWorktree ||
      getWorktreeExecutionHostId(tree, repo) !== 'local'
    ) {
      return false
    }
    if (branch === CHARTER_BRANCH || branch === 'bw/metrics-refresh') {
      return tree.branch.replace(/^refs\/heads\//, '') === branch
    }
    const binding = normalizeStoredWorkbenchVersionBinding(tree.workbenchVersionBinding)
    return binding?.version === request.version && binding?.workflow === request.workflow
  })
  if (!matches.length) {
    return null
  }
  const [tree] = matches
  if (matches.length !== 1 || tree.isArchived || tree.runtimeOwnerEnvironmentId) {
    throw new Error('固定工作区已归档或登记不唯一，请核对。')
  }
  const root = await assertTreeGitIdentity({ repoPath: repo.path, worktreePath: tree.path }, branch)
  return { root, tree }
}

function fileInWorkspace(
  root: string,
  request: ProjectMaterialRequest,
  path: string,
  create: boolean
) {
  const { workflow, version } = request
  if ((workflow === 'plan' || workflow === 'acceptance') && version) {
    return resolveVersionDocumentPath(root, workflow, version, create)
  }
  return resolveProjectDocumentPath(root, path, create)
}

export async function readFileDraft(root: string, request: ProjectMaterialRequest) {
  const { path } = selectedFile(request)
  try {
    const file = await fileInWorkspace(root, request, path, false)
    const stat = await lstat(file)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > materialLimit) {
      throw new Error('工作稿类型或大小异常。')
    }
    const bytes = await readFile(file)
    return { path, raw: bytes.toString('utf8'), revision: historySnapshotRevision(bytes) }
  } catch (error) {
    if (isMissingFile(error)) {
      return undefined
    }
    throw error
  }
}

export async function readDraft(
  runtime: ProjectMaterialRuntime,
  repo: Repo,
  request: ProjectMaterialRequest
) {
  const workspace = await draftWorkspace(runtime, repo, request)
  return workspace ? readFileDraft(workspace.root, request) : undefined
}

export async function saveDraft(
  runtime: ProjectMaterialRuntime,
  repo: Repo,
  request: ProjectMaterialRequest,
  raw: string,
  check: () => Promise<void>
) {
  const { path } = selectedFile(request)
  validateMaterial(path, raw, true)
  const workspace = await draftWorkspace(runtime, repo, request)
  if (!workspace) {
    if (request.action === 'archive' && request.expectedRevision === null) {
      return undefined
    }
    throw new Error('请先准备对应的资料工作区。')
  }
  const { root, tree } = workspace
  const changed = () => new Error('资料工作区或草稿已变化，请刷新后重试。')
  return withMaterialDocumentLock(
    await fileInWorkspace(root, request, path, true),
    async (file, isCurrent) => {
      const current = await readFileDraft(root, request)
      if ((current?.revision ?? null) !== request.expectedRevision) {
        throw changed()
      }
      if (current?.raw === raw) {
        await check()
        return current
      }
      const written = await writeFileDurableIfCurrent(
        durableWriteTempPath(file),
        file,
        raw,
        async () => {
          const active = await draftWorkspace(runtime, repo, request)
          if (
            active?.root !== root ||
            active.tree.id !== tree.id ||
            active.tree.instanceId !== tree.instanceId
          ) {
            return false
          }
          await check()
          const latest = await readFileDraft(root, request)
          return isCurrent() && (latest?.revision ?? null) === request.expectedRevision
        }
      )
      const saved = await readFileDraft(root, request)
      if (!written || saved?.raw !== raw) {
        throw changed()
      }
      return saved
    }
  )
}

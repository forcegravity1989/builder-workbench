import type { MilestoneSnapshot } from './project-milestones'
import type { Repo } from '../repository/repo-types'
import type { VersionWorkspacePrepareResult } from './version-workspace-prepare'

const materialPrefix = 'bw-material-'
export const projectMaterialRepoId = (anchorId: string) => materialPrefix + anchorId
export const isProjectMaterialRepo = (repo: Pick<Repo, 'id'>) => repo.id.startsWith(materialPrefix)

export const PROJECT_SNAPSHOT_PATH = '.bw/metrics/snapshots/project.json'
export const PROJECT_METRICS_PATH = '.bw/metrics.toml'

export type ProjectMaterialWorkflow = 'plan' | 'acceptance' | 'charter' | 'milestones'

export type ProjectMaterialRequest = {
  anchorId: string
  action: 'peek' | 'ensure' | 'read' | 'prepare' | 'save' | 'archive' | 'sync'
  versionsOnly?: boolean
  projectId?: string
  keepLocalAt?: string
  version?: string
  workflow?: ProjectMaterialWorkflow | 'metrics' | 'snapshot'
  /** Only read a specific local main commit. */
  revision?: string
  /** Current local main for save/archive. */
  expectedHead?: string
  /** Draft byte revision for save/archive. null means no working copy. */
  expectedRevision?: string | null
  /** Explicitly confirmed replacement for the selected file only. */
  raw?: string
}

export type ProjectMaterialSnapshot = {
  repo: Repo
  head: string
  files: Record<string, string>
  draft?: { path: string; raw: string; revision: string }
  prepared?: VersionWorkspacePrepareResult
  projectWorktreeId?: string
  milestoneSchedule?: MilestoneSnapshot
  conflicts?: { paths: string[]; revision: string }
  warning?: string
}

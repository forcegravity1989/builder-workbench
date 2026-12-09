import { WORKBENCH_MATERIAL_METHODS } from './workbench-materials'
import { WORKBENCH_VERSION_BINDING_METHODS } from './workbench-version-binding'
import { WORKBENCH_FIXED_WORKSPACE_METHODS } from './workbench-fixed-workspace'
import { WORKBENCH_HISTORY_METHODS } from './workbench-history'
import { MONICA_SUPPORT_METHOD } from './workbench-support'
import { WORKBENCH_SKILL_METHODS } from './workbench-skills'
import { WORKBENCH_VERSION_WORKSPACE_METHODS } from './workbench-version-workspace'
import { WORKBENCH_ARCHIVE_METHODS } from './workbench-archive'
import { WORKBENCH_METRICS_METHODS } from './workbench-metrics'
import { WORKBENCH_TRUNK_METHODS } from './workbench-trunk'
import { WORKBENCH_CHARTER_METHODS } from './workbench-charter'
import { WORKBENCH_MILESTONE_METHODS } from './workbench-milestones'
import { WORKBENCH_PACKAGE_METHODS } from './workbench-package'
import { WORKBENCH_RELEASE_METHODS } from './workbench-release'
import { WORKBENCH_PROTOTYPE_REVIEW_METHODS } from './workbench-prototype-review-notifications'
import { WORKBENCH_REVIEW_NOTIFICATION_METHODS } from './workbench-review-notifications'
import { WORKBENCH_SHARE_METHODS } from './workbench-share'
import { WORKBENCH_REPO_REMOVAL_METHODS } from './workbench-repo-removal'
import { WORKBENCH_PROTOTYPE_REVIEW_ANNOTATION_METHODS } from './workbench-prototype-review-annotations'
import { WORKBENCH_WORKTREE_COPY_METHODS } from './workbench-worktree-copy'
import { CODEHUB_METHODS } from './codehub'

export const WORKBENCH_RPC_METHODS = [
  ...WORKBENCH_MATERIAL_METHODS,
  ...WORKBENCH_VERSION_BINDING_METHODS,
  ...WORKBENCH_FIXED_WORKSPACE_METHODS,
  ...WORKBENCH_HISTORY_METHODS,
  MONICA_SUPPORT_METHOD,
  ...WORKBENCH_SKILL_METHODS,
  ...WORKBENCH_VERSION_WORKSPACE_METHODS,
  ...WORKBENCH_ARCHIVE_METHODS,
  ...WORKBENCH_METRICS_METHODS,
  ...WORKBENCH_TRUNK_METHODS,
  ...WORKBENCH_CHARTER_METHODS,
  ...WORKBENCH_MILESTONE_METHODS,
  ...WORKBENCH_PACKAGE_METHODS,
  ...WORKBENCH_RELEASE_METHODS,
  ...WORKBENCH_PROTOTYPE_REVIEW_METHODS,
  ...WORKBENCH_REVIEW_NOTIFICATION_METHODS,
  ...WORKBENCH_SHARE_METHODS,
  ...WORKBENCH_REPO_REMOVAL_METHODS,
  ...WORKBENCH_PROTOTYPE_REVIEW_ANNOTATION_METHODS,
  ...WORKBENCH_WORKTREE_COPY_METHODS,
  ...CODEHUB_METHODS
] as const

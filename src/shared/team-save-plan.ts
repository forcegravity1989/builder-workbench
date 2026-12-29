import type { TeamDirectory } from './team-directory'
import type { WelinkOperation } from './team-settings-loading'

export function resolveTeamLoadOperation(
  operation: 'read' | 'bind' | 'switch' | 'refresh',
  hadVisibleDirectory: boolean
): WelinkOperation {
  if (operation === 'read') {
    return hadVisibleDirectory ? 'revalidate' : 'initial-load'
  }
  return operation
}

export type TeamSavePlan = {
  /** Whether local host/directory edits must be written before (or instead of) project registration. */
  writeDirectoryChanges: boolean
  /** Whether checked projects should be registered during the bottom "Save to group space" action. */
  registerSelectedProjects: boolean
  /** True when at least one checked project is a multi-repo shared project requiring explicit confirmation copy. */
  requiresSharedConfirmation: boolean
  /** Number of valid, still-available checked projects to register. */
  pendingProjectCount: number
  /** Concise status cue next to the Save button, or null when nothing is pending. */
  pendingNotice: string | null
  /** Primary Save button label reflecting whether checked projects (and shared confirmation) are included. */
  saveButtonLabel: string
}

export function computeTeamSavePlan(args: {
  directoryExists: boolean
  editedLocally: boolean
  selectedProjectIds: readonly string[]
  availableProjectIds: ReadonlySet<string>
  sharedProjectIds: ReadonlySet<string>
}): TeamSavePlan {
  const validSelected = args.selectedProjectIds.filter((id) => args.availableProjectIds.has(id))
  const pendingProjectCount = validSelected.length
  const sharedCount = validSelected.filter((id) => args.sharedProjectIds.has(id)).length
  const registerSelectedProjects = pendingProjectCount > 0
  const writeDirectoryChanges =
    args.editedLocally || (!args.directoryExists && !registerSelectedProjects)
  const requiresSharedConfirmation = sharedCount > 0

  let pendingNotice: string | null = null
  if (args.editedLocally && pendingProjectCount > 0) {
    pendingNotice = `有未保存的主机更改与 ${pendingProjectCount} 个待登记项目`
  } else if (pendingProjectCount > 0) {
    pendingNotice = `已选 ${pendingProjectCount} 个待登记项目`
  } else if (args.editedLocally) {
    pendingNotice = '有未保存的主机更改'
  }

  const saveButtonLabel = requiresSharedConfirmation
    ? '确认登记并保存到群空间'
    : registerSelectedProjects
      ? '登记并保存到群空间'
      : '保存到群空间'

  return {
    writeDirectoryChanges,
    registerSelectedProjects,
    requiresSharedConfirmation,
    pendingProjectCount,
    pendingNotice,
    saveButtonLabel
  }
}

export function patchTeamDirectoryHost(
  directory: TeamDirectory | null,
  memberId: string,
  patch: Partial<TeamDirectory['hosts'][number]>
): TeamDirectory | null {
  if (!directory) {
    return directory
  }
  return {
    ...directory,
    hosts: directory.hosts.map((host) =>
      host.member_id === memberId ? { ...host, ...patch } : host
    )
  }
}

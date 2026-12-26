import type { TeamDirectory, TeamDirectoryWriteResult } from '../../../shared/team-directory'
import { isPlaceholderTeamName, normalizeTeamName } from '../../../shared/team-name'
import { computeTeamSavePlan } from '../../../shared/team-save-plan'
import { formatTeamDirectorySaveError } from '../../../shared/team-collaboration-error'
import {
  isTeamBound,
  rememberAdditionalTeamBinding,
  rememberedTeamBinding,
  rememberedTeamBindingName,
  rememberTeamBinding,
  rememberTeamBindingName,
  type TeamBinding
} from './team-hosts'

export async function fetchAndPersistTeamDirectory(args: {
  memberSessionId: string
  groupId: string
  spaceId: string
  operation: 'read' | 'bind' | 'switch' | 'refresh'
  name?: string
  savedBinding: TeamBinding | null
  openBoundTeam: boolean
  writeCache: (
    directory: TeamDirectory,
    fileId: string | null,
    memberId: string | null,
    groupId: string,
    spaceId: string
  ) => void
}): Promise<{
  result: Awaited<ReturnType<typeof window.api.teamCollaboration.readDirectory>>
  nextBinding?: TeamBinding
  backfilledName?: string
  earlyReturn: boolean
}> {
  const { groupId, spaceId, operation, name, savedBinding, openBoundTeam, writeCache } = args
  const existingPrimary = rememberedTeamBinding()
  const isolated = savedBinding
    ? savedBinding.groupId !== existingPrimary.groupId
    : Boolean(existingPrimary.groupId)
  const isBindingChange = operation === 'bind' || operation === 'switch'
  if (isBindingChange && isTeamBound(groupId, spaceId, savedBinding?.groupId)) {
    throw new Error('此 WeLink 群已绑定。')
  }
  const existingName =
    name ?? (rememberedTeamBindingName(groupId, spaceId) || savedBinding?.name || '')
  const result = await window.api.teamCollaboration.readDirectory({
    groupId,
    spaceId,
    ...(isolated ? { preview: true } : {}),
    ...(operation === 'refresh'
      ? { refresh: true }
      : { memberSessionId: args.memberSessionId, switching: operation !== 'read' }),
    resolveName: isPlaceholderTeamName(existingName, groupId)
  })
  const resolvedName =
    normalizeTeamName(name, groupId) ||
    normalizeTeamName(result.groupName, groupId) ||
    normalizeTeamName(existingName, groupId)
  writeCache(result.directory, result.fileId, result.currentMemberId, groupId, spaceId)
  if (isBindingChange) {
    const nextBinding = { groupId, spaceId, name: resolvedName }
    if (isolated) {
      rememberAdditionalTeamBinding(nextBinding, savedBinding ?? undefined)
    } else {
      rememberTeamBinding(groupId, spaceId, resolvedName)
    }
    return { result, nextBinding, earlyReturn: operation === 'bind' && !openBoundTeam }
  }
  const backfilledName =
    resolvedName && rememberTeamBindingName(groupId, spaceId, resolvedName)
      ? resolvedName
      : undefined
  return { result, backfilledName, earlyReturn: false }
}

type ConfirmedRegistration = Awaited<ReturnType<typeof window.api.teamCollaboration.readDirectory>>

export type TeamProjectRegistrationOutcome = { registeredIds: string[] } & (
  | { ok: true; confirmed: ConfirmedRegistration }
  | { ok: false; confirmed?: ConfirmedRegistration | null; reason?: string }
)

export type TeamSettingsSaveResult =
  | {
      outcome: 'saved'
      hostSaved: boolean
      projectsRegistered: boolean
      latestDirectory: TeamDirectory
      syncedNotice: string
    }
  | {
      outcome: 'partial'
      hostSaved: true
      projectsRegistered: false
      latestDirectory: TeamDirectory
      errorBanner: string
    }
  | { outcome: 'registration-failed'; errorBanner?: string }
  | {
      outcome: 'failed'
      hostSaved: false
      projectsRegistered: false
      latestDirectory: TeamDirectory
      errorBanner?: string
      errorToast?: string
      cause?: unknown
    }

export async function executeTeamSettingsSave(args: {
  directory: TeamDirectory
  baseFileId: string | null
  baseDirectory: TeamDirectory
  memberId: string
  editedLocally: boolean
  selectedProjectIds: readonly string[]
  availableProjectIds: ReadonlySet<string>
  sharedProjectIds: ReadonlySet<string>
  writeDirectory: (
    directory: TeamDirectory,
    baseFileId: string | null,
    baseDirectory: TeamDirectory,
    memberId: string
  ) => Promise<TeamDirectoryWriteResult>
  registerProjects: () => Promise<TeamProjectRegistrationOutcome>
  onHostWritten: (directory: TeamDirectory, fileId: string) => void
  onNotifyChanged: () => void
  onSyncHosts: (latestDirectory: TeamDirectory, currentMemberId?: string | null) => void
}): Promise<TeamSettingsSaveResult> {
  const plan = computeTeamSavePlan({
    editedLocally: args.editedLocally,
    selectedProjectIds: args.selectedProjectIds,
    availableProjectIds: args.availableProjectIds,
    sharedProjectIds: args.sharedProjectIds
  })

  let hostSaved = false
  let latestDirectory = args.directory

  try {
    if (plan.writeDirectoryChanges) {
      const written = await args.writeDirectory(
        args.directory,
        args.baseFileId,
        args.baseDirectory,
        args.memberId
      )
      hostSaved = true
      latestDirectory = written.directory
      args.onHostWritten(latestDirectory, written.fileId)
    }
  } catch (cause) {
    const copy = formatTeamDirectorySaveError(cause)
    return {
      outcome: 'failed',
      hostSaved: false,
      projectsRegistered: false,
      latestDirectory,
      errorBanner: copy.banner,
      errorToast: copy.toast,
      cause
    }
  }

  if (plan.registerSelectedProjects) {
    const reg = await args.registerProjects()
    latestDirectory = reg.confirmed?.directory ?? latestDirectory
    if (hostSaved || reg.confirmed) {
      args.onNotifyChanged()
      args.onSyncHosts(latestDirectory, reg.confirmed?.currentMemberId)
    }
    if (!reg.ok) {
      if (hostSaved) {
        return {
          outcome: 'partial',
          hostSaved: true,
          projectsRegistered: false,
          latestDirectory,
          errorBanner: `主机配置已保存到群空间，但项目登记未完成。${reg.reason ?? '已保留项目勾选，可直接重试。'}`
        }
      }
      return { outcome: 'registration-failed', errorBanner: reg.reason }
    }
    return {
      outcome: 'saved',
      hostSaved,
      projectsRegistered: true,
      latestDirectory,
      syncedNotice: '已登记团队项目并保存到 WeLink 群空间'
    }
  }

  args.onNotifyChanged()
  args.onSyncHosts(latestDirectory)
  return {
    outcome: 'saved',
    hostSaved: true,
    projectsRegistered: false,
    latestDirectory,
    syncedNotice: '已保存到 WeLink 群空间'
  }
}

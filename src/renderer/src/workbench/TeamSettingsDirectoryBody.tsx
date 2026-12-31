import type { Ref } from 'react'
import type { Repo } from '../../../shared/repository/repo-types'
import type { TeamDirectory } from '../../../shared/team-directory'
import type { WelinkWaitState } from '../../../shared/team-settings-loading'
import type { ProjectManifest } from '../../../shared/workbench/team-project'
import { TeamSettingsIdentity } from './TeamSettingsIdentity'
import { TeamSettingsMembers } from './TeamSettingsMembers'
import {
  TeamDirectoryFilePreviewDialog,
  TeamSettingsFooter,
  TeamSettingsProjectsSection
} from './TeamSettingsProjectsSection'
import { WelinkSyncBanner } from './TeamSettingsSkeleton'
import type { TeamBinding } from './team-hosts'

export type TeamSettingsDirectoryBodyProps = {
  fadeDirectoryIn: boolean
  binding: TeamBinding
  directory: TeamDirectory
  switchButtonRef: Ref<HTMLButtonElement>
  currentMemberId: string | null
  loading: boolean
  saving: boolean
  canSave: boolean
  retryLabel?: string
  busy: boolean
  continuing: boolean
  loadFailed: boolean
  editedLocally: boolean
  readWaitState: WelinkWaitState | null
  activeBannerWaitState: WelinkWaitState | null
  syncedNotice: string | null
  activeErrorNotice: string | null
  justSaved: boolean
  pendingNotice: string | null
  saveButtonLabel: string
  generatingHostId: string | null
  registeredProjects: TeamDirectory['projects']
  availableProjects: Repo[]
  manifests: Map<string, ProjectManifest>
  selectedProjectIds: string[]
  projectRegisterOpen: boolean
  filePreviewOpen: boolean
  onEditTeam: () => void
  onBannerRetry?: () => void
  onRefresh: () => void
  onEndpointChange: (memberId: string, endpoint: string) => void
  onGenerateHostAddress: (memberId: string) => void
  onUnregisterProject: (entry: TeamDirectory['projects'][number]) => void
  onOpenRegister: () => void
  onCancelRegister: () => void
  onToggleProject: (repoId: string, checked: boolean) => void
  onRegisterProjects: () => void
  onPreviewFile: () => void
  onFilePreviewOpenChange: (open: boolean) => void
  onSave: () => void
}

export function TeamSettingsDirectoryBody({
  fadeDirectoryIn,
  binding,
  directory,
  switchButtonRef,
  currentMemberId,
  loading,
  saving,
  canSave,
  retryLabel,
  busy,
  continuing,
  loadFailed,
  editedLocally,
  readWaitState,
  activeBannerWaitState,
  syncedNotice,
  activeErrorNotice,
  justSaved,
  pendingNotice,
  saveButtonLabel,
  generatingHostId,
  registeredProjects,
  availableProjects,
  manifests,
  selectedProjectIds,
  projectRegisterOpen,
  filePreviewOpen,
  onEditTeam,
  onBannerRetry,
  onRefresh,
  onEndpointChange,
  onGenerateHostAddress,
  onUnregisterProject,
  onOpenRegister,
  onCancelRegister,
  onToggleProject,
  onRegisterProjects,
  onPreviewFile,
  onFilePreviewOpenChange,
  onSave
}: TeamSettingsDirectoryBodyProps): React.JSX.Element {
  return (
    <div className={fadeDirectoryIn ? 'wb-team-fade-in space-y-3' : 'space-y-3'}>
      <TeamSettingsIdentity
        binding={binding}
        directory={directory}
        editButtonRef={switchButtonRef}
        busy={busy}
        onEdit={onEditTeam}
      />
      <WelinkSyncBanner
        waitState={activeBannerWaitState}
        syncedNotice={syncedNotice}
        errorNotice={activeErrorNotice}
        onRetry={onBannerRetry}
        retryLabel={retryLabel}
      />
      <div className="max-h-[58vh] space-y-3 overflow-y-auto scrollbar-sleek px-0.5">
        <TeamSettingsMembers
          hosts={directory.hosts}
          currentMemberId={currentMemberId}
          loading={loading}
          disabled={busy || continuing}
          refreshDisabled={busy || continuing || (!currentMemberId && !activeErrorNotice)}
          refreshTooltip={
            loading
              ? (readWaitState?.message ?? '正在从 WeLink 同步团队目录…')
              : !currentMemberId
                ? '重新查询 WeLink 群成员并读取团队目录'
                : '从 WeLink 刷新团队目录，群成员在重新打开团队设置时更新'
          }
          generatingHostId={generatingHostId}
          onRefresh={onRefresh}
          onEndpointChange={onEndpointChange}
          onGenerateHostAddress={onGenerateHostAddress}
        />
        <TeamSettingsProjectsSection
          projects={registeredProjects}
          availableProjects={availableProjects}
          manifests={manifests}
          currentMemberId={currentMemberId}
          continuing={continuing}
          onUnregister={continuing ? undefined : onUnregisterProject}
          selectedProjectIds={selectedProjectIds}
          projectRegisterOpen={projectRegisterOpen}
          busy={busy}
          saving={saving}
          editedLocally={editedLocally}
          canRegister={!busy && Boolean(currentMemberId) && !loadFailed && !editedLocally}
          canOpenRegister={!busy && Boolean(currentMemberId) && !loadFailed}
          onOpenRegister={onOpenRegister}
          onCancelRegister={onCancelRegister}
          onToggleProject={onToggleProject}
          onRegisterProjects={onRegisterProjects}
        />
      </div>
      <TeamSettingsFooter
        saving={saving}
        justSaved={justSaved}
        pendingNotice={pendingNotice}
        saveLabel={saveButtonLabel}
        disabled={busy || loadFailed || !currentMemberId || !canSave}
        onPreviewFile={onPreviewFile}
        onSave={onSave}
      />
      <TeamDirectoryFilePreviewDialog
        open={filePreviewOpen}
        directory={directory}
        onOpenChange={onFilePreviewOpenChange}
      />
    </div>
  )
}

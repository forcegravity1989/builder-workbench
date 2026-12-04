import React, { useCallback, useMemo } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import {
  AutomationRemovalPreviewList,
  useAutomationRemovalPreview
} from '../../../automations/AutomationRemovalPreview'
import { loadRepoAutomationRemovalPreview } from '@/store/repos/automation-removal-preview'
import {
  getRepoExecutionHostId,
  isRuntimeOwnedSshTargetId,
  normalizeExecutionHostId,
  parseExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import { countOpenRepoTerminalTabs } from '@/store/repos/repo-removal'
import { worktreeBelongsToHost, repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { repoMatchesRemovalRegistration } from '@/store/repos/repo-removal-registration'
import type { RepoRegistrationSnapshot } from '../../../../../../shared/workbench/repo-removal'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { getRecipeVmSshTargetForHost } from '@/runtime/ephemeral-vm/recipe-vm-managed-host'
import { RemovalUnsavedFilesNotice } from './RemovalUnsavedFilesNotice'
import { confirmUnsavedDiscard } from '@/store/slices/worktrees/teardown/removed-workspace-unsaved-files'
import { projectRemovalTargets } from './removal-unsaved-files'
import {
  selectDetectedWorktreesByRepo,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'

// NUL cannot occur in project names, so translated name-token splitting is unambiguous.
const NAME_TOKEN = '\u0000'

const RemoveFolderDialog = React.memo(function RemoveFolderDialog() {
  const t = useTranslate()
  useUiLanguageRevision()
  const activeModal = useAppStore((s) => s.activeModal)
  const modalData = useAppStore((s) => s.modalData)
  const closeModal = useAppStore((s) => s.closeModal)
  const removeProject = useAppStore((s) => s.removeProject)

  const isOpen = activeModal === 'confirm-remove-folder'
  const workbench = isWorkbenchShell()
  const repoId = typeof modalData.repoId === 'string' ? modalData.repoId : ''
  const displayName = typeof modalData.displayName === 'string' ? modalData.displayName : ''
  const hostId =
    typeof modalData.hostId === 'string' ? normalizeExecutionHostId(modalData.hostId) : null
  const registration = modalData.projectRemovalRegistration as
    | (RepoRegistrationSnapshot & Pick<Repo, 'pairedRegistration'>)
    | null
    | undefined
  const confirmed = useMemo(
    () => (registration ? { path: registration.path, addedAt: registration.addedAt } : undefined),
    [registration]
  )
  const selectedRegistration = useAppStore((s) =>
    hostId ? s.repos.find((repo) => repoMatchesHostIdentity(repo, repoId, hostId)) : undefined
  )
  const host = parseExecutionHostId(hostId)
  const hostLabel = useAppStore((s) => {
    if (!workbench || !hostId) {
      return null
    }
    const label = selectExecutionHostDisplayLabel(s, hostId, { t })
    const pairedHostId = (registration ?? selectedRegistration)?.pairedRegistration?.hostId
    return host?.kind === 'runtime' &&
      pairedHostId &&
      parseExecutionHostId(pairedHostId)?.kind === 'ssh'
      ? `${label} / ${selectExecutionHostDisplayLabel(s, pairedHostId, { sshEnvironmentId: host.environmentId, t })}`
      : label
  })
  const registrationChanged =
    registration === null ||
    (workbench && !selectedRegistration) ||
    (confirmed !== undefined &&
      (!selectedRegistration ||
        !repoMatchesRemovalRegistration(selectedRegistration, confirmed))) ||
    (workbench &&
      registration !== undefined &&
      (registration.pairedRegistration?.hostId !==
        selectedRegistration?.pairedRegistration?.hostId ||
        registration.pairedRegistration?.pairingRevision !==
          selectedRegistration?.pairedRegistration?.pairingRevision))

  // Remote files remain on the named host’s disk; ghost-host labels explain where recovery is possible.
  const sshConnectionId = useAppStore(
    (s) =>
      s.repos
        .find((repo) => repo.id === repoId && (!hostId || getRepoExecutionHostId(repo) === hostId))
        ?.connectionId?.trim() ?? null
  )
  const sshHostLabel = useAppStore((s) => {
    if (!sshConnectionId) {
      return null
    }
    return (
      s.sshTargetLabels.get(sshConnectionId) ??
      s.removedSshTargetLabels.get(sshConnectionId) ??
      sshConnectionId
    )
  })

  const removePreview = useAutomationRemovalPreview(
    isOpen && repoId && !registrationChanged ? `repo:${repoId}:${hostId ?? ''}` : null,
    () => loadRepoAutomationRemovalPreview(useAppStore.getState(), repoId, hostId)
  )

  const onRecipeVmServer = useAppStore(
    (s) =>
      getRecipeVmSshTargetForHost(s.runtimeEnvironments, hostId) !== null ||
      (selectWorktreesByRepo(s)[repoId] ?? []).some(
        (worktree) =>
          worktree.hostId === hostId && worktree.ephemeralVmCheckoutMode === 'provisioned-root'
      )
  )

  const worktreesByRepo = useAppStore((s) => selectWorktreesByRepo(s))
  const detectedWorktreesByRepo = useAppStore((s) => selectDetectedWorktreesByRepo(s))
  const unsavedTargets = useMemo(
    () =>
      projectRemovalTargets(
        { worktreesByRepo, detectedWorktreesByRepo },
        repoId ? [{ repoId, hostId }] : []
      ),
    [detectedWorktreesByRepo, hostId, repoId, worktreesByRepo]
  )

  // The main checkout is the project itself; every other row on this host leaves Orca with it (#17645).
  const linkedWorkspaceCount = useMemo(
    () =>
      hostId
        ? (worktreesByRepo[repoId] ?? []).filter(
            (worktree) => !worktree.isMainWorktree && worktreeBelongsToHost(worktree, hostId)
          ).length
        : 0,
    [hostId, repoId, worktreesByRepo]
  )
  const linkedWorkspaceWarning =
    linkedWorkspaceCount === 0
      ? null
      : t(
          'auto.components.sidebar.RemoveFolderDialog.linkedWorkspaceWarning',
          '{{count}} workspaces in this project will also be removed from Orca.',
          {
            count: linkedWorkspaceCount,
            defaultValue_one: '{{count}} workspace in this project will also be removed from Orca.'
          }
        )

  const openTerminalCount = useAppStore((s) =>
    repoId && hostId ? countOpenRepoTerminalTabs(s, repoId, hostId) : 0
  )
  const openTerminalWarning =
    openTerminalCount === 0
      ? null
      : t(
          'auto.components.sidebar.RemoveFolderDialog.openTerminalWarning',
          '{{count}} open terminals in this project will be closed.',
          {
            count: openTerminalCount,
            defaultValue_one: '{{count}} open terminal in this project will be closed.'
          }
        )

  // Translate the whole sentence for reorderable locales, then restore emphasis at the name sentinel.
  const description =
    onRecipeVmServer || isRuntimeOwnedSshTargetId(sshConnectionId)
      ? t(
          'auto.components.sidebar.RemoveFolderDialog.removeDescriptionVmRecipe',
          'This removes {{name}} from Orca. Its VM recipe determines whether the environment and its files are permanently deleted.',
          { name: NAME_TOKEN }
        )
      : workbench && host?.kind === 'runtime'
        ? t(
            'auto.components.sidebar.RemoveFolderDialog.removeDescriptionRuntime',
            'Remove the registration for {{name}} on this host. Its files stay on that host.',
            { name: NAME_TOKEN }
          )
        : sshHostLabel
          ? t(
              'auto.components.sidebar.RemoveFolderDialog.removeDescriptionSsh',
              'This only removes {{name}} from Orca. Its files stay on {{host}} — re-add that SSH host to recover it.',
              { name: NAME_TOKEN, host: sshHostLabel }
            )
          : t(
              'auto.components.sidebar.RemoveFolderDialog.removeDescriptionLocal',
              'This only removes {{name}} from Orca. It is still on your disk.',
              { name: NAME_TOKEN }
            )
  const [descriptionBeforeName, descriptionAfterName] = description.split(NAME_TOKEN)

  const handleConfirm = useCallback(() => {
    // Require the opener’s host so same-ID rows on other hosts cannot be removed.
    if (registrationChanged) {
      return
    }
    if (repoId && hostId) {
      void removeProject(repoId, {
        hostId,
        expectedRegistration: confirmed,
        errorFeedback: 'toast',
        confirmedDiscards: confirmUnsavedDiscard(useAppStore.getState, unsavedTargets),
        // Why: this dialog lists the affected automations above, so the human-confirmed
        // removal cascades them (#754).
        cascadeAutomations: true
      })
    }
    closeModal()
  }, [closeModal, confirmed, hostId, registrationChanged, removeProject, repoId, unsavedTargets])

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        closeModal()
      }
    },
    [closeModal]
  )

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent surface="security" className="max-w-sm sm:max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="text-sm">
            {t('auto.components.sidebar.RemoveFolderDialog.b79b39d865', 'Remove Project')}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {descriptionBeforeName}
            <span className="break-all font-medium text-foreground">{displayName}</span>
            {descriptionAfterName}
            {hostLabel && selectedRegistration ? (
              <span className="mt-2 block break-all font-medium text-foreground">
                {hostLabel} · {confirmed?.path ?? selectedRegistration.path}
              </span>
            ) : null}
          </DialogDescription>
          {registrationChanged ? (
            <p className="text-xs text-destructive">
              {t(
                'workbench.projectRemoval.registrationChanged',
                'The project registration changed. Close this dialog and confirm removal again.'
              )}
            </p>
          ) : null}
          {linkedWorkspaceWarning ? (
            <p className="text-xs font-medium text-foreground">{linkedWorkspaceWarning}</p>
          ) : null}
          {openTerminalWarning ? (
            <p className="text-xs font-medium text-foreground">{openTerminalWarning}</p>
          ) : null}
        </DialogHeader>
        <RemovalUnsavedFilesNotice targets={unsavedTargets} enabled={isOpen} />
        {!registrationChanged ? (
          <AutomationRemovalPreviewList
            automations={removePreview.automations}
            loading={removePreview.loading}
            error={removePreview.error}
          />
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)}>
            {t('auto.components.sidebar.RemoveFolderDialog.d36883e046', 'Cancel')}
          </Button>
          <Button variant="destructive" onClick={handleConfirm} disabled={registrationChanged}>
            {t('auto.components.sidebar.RemoveFolderDialog.4dc5b5065b', 'Remove')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

export default RemoveFolderDialog

import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { ArrowRight, Loader2, Share2 } from 'lucide-react'
import type { ArtifactWriteRequest } from '../../../../shared/artifacts/artifacts'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { useOrcaTeamFeatureBlocked } from '@/lib/orca-team-policy'
import { ORCA_CLOUD_TEAM_POLICY_FLAGS } from '../../../../shared/orca-profiles/orca-cloud-team-policy'
import { ArtifactPublishedLinkPanel } from './ArtifactPublishedLinkPanel'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import { getPublishedArtifactLink } from './artifact-published-link-client'
import { publishArtifactFromSurface } from './artifact-publish-flow'
import { OrcaSignInButton, OrcaSignInWaitNotice } from '../orca-profiles/OrcaSignInProgress'
import { setSharedArtifactWorkspace, ShareLinkError } from './share-server-client'
import type { ShareWorkspaceTarget } from '../../../../shared/workbench/share'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'

type PublishedLinkLookup = {
  key: string
  status: 'loading' | 'loaded' | 'error'
  shareUrl: string | null
  workspaceShared?: true
  workspaceCleanupPending?: true
  workspaceAttachPending?: true
}

export function ArtifactPublishButton({
  sourceKey,
  createRequest,
  workspaceTarget,
  className,
  variant = 'ghost',
  size = 'icon-sm',
  disabled,
  anchorRef,
  open: controlledOpen,
  onOpenChange
}: {
  sourceKey: string
  createRequest: () => Promise<ArtifactWriteRequest>
  workspaceTarget?: ShareWorkspaceTarget
  className?: string
  /** For a toolbar whose other buttons use a different style. */
  variant?: React.ComponentProps<typeof Button>['variant']
  size?: React.ComponentProps<typeof Button>['size']
  disabled?: boolean
} & (
  | { anchorRef?: never; open?: never; onOpenChange?: never }
  | {
      anchorRef?: RefObject<HTMLButtonElement | null>
      open: boolean
      onOpenChange: (open: boolean) => void
    }
)): React.JSX.Element {
  const t = useTranslate()
  const [ownOpen, setOwnOpen] = useState(false)
  const open = controlledOpen ?? ownOpen
  const setOpen = onOpenChange ?? setOwnOpen
  const [publishing, setPublishing] = useState(false)
  const [attachWorkspace, setAttachWorkspace] = useState(false)
  const [workspaceError, setWorkspaceError] = useState('')
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  const attachId = useId()
  const [lookupRevision, setLookupRevision] = useState(0)
  const [linkLookup, setLinkLookup] = useState<PublishedLinkLookup | null>(null)
  const lookupSequence = useRef(0)
  const popoverContentRef = useRef<HTMLDivElement>(null)
  const dismissedByExternalFocusRef = useRef(false)
  const authStatus = useAppStore((state) => state.orcaProfileAuthStatus)
  const openSettingsPage = useAppStore((state) => state.openSettingsPage)
  const openSettingsTarget = useAppStore((state) => state.openSettingsTarget)
  const settings = useAppStore((state) => state.settings)
  const workbench = isWorkbenchShell()
  const webOnly = workbench && isWebClientLocation()
  const signedIn = workbench || authStatus?.state === 'connected'
  const cloudTeamBlocked = useOrcaTeamFeatureBlocked(ORCA_CLOUD_TEAM_POLICY_FLAGS.artifactSharing)
  const teamBlocked = !workbench && cloudTeamBlocked
  const sharingEnabled = workbench || (!teamBlocked && settings?.artifactSharingEnabled === true)
  const accountKey = workbench
    ? 'workbench-share'
    : authStatus?.state === 'connected'
      ? JSON.stringify([
          authStatus.activeProfileId,
          authStatus.cloud?.userId ?? null,
          authStatus.cloud?.cloudProfileId ?? null,
          authStatus.cloud?.activeOrgId ?? null
        ])
      : null
  const lookupKey = accountKey ? JSON.stringify([accountKey, sourceKey]) : null
  const currentLookup = linkLookup?.key === lookupKey ? linkLookup : null
  const checkingLink =
    signedIn && currentLookup?.status !== 'loaded' && currentLookup?.status !== 'error'
  const publishedLink = currentLookup?.status === 'loaded' ? currentLookup.shareUrl : null
  const workspaceShared = currentLookup?.workspaceShared === true
  const canAttachWorkspace =
    useAppStore((state) =>
      Boolean(
        workspaceTarget && !runtimeEnvironmentIdOrLocalUnlessTwin(state, workspaceTarget.worktreeId)
      )
    ) &&
    workbench &&
    !webOnly
  const busy = publishing
  const blocked = disabled || busy

  useEffect(() => {
    const sequence = ++lookupSequence.current
    if (!open || !lookupKey || webOnly) {
      setLinkLookup(null)
      return
    }
    setLinkLookup({ key: lookupKey, status: 'loading', shareUrl: null })
    void getPublishedArtifactLink(sourceKey)
      .then((link) => {
        if (lookupSequence.current === sequence) {
          setLinkLookup({
            key: lookupKey,
            status: 'loaded',
            shareUrl: link?.shareUrl ?? null,
            workspaceShared: link?.workspaceShared,
            workspaceCleanupPending: link?.workspaceCleanupPending,
            workspaceAttachPending: link?.workspaceAttachPending
          })
        }
      })
      .catch((error: unknown) => {
        console.error('Failed to check published artifact link:', error)
        if (lookupSequence.current === sequence) {
          setLinkLookup({ key: lookupKey, status: 'error', shareUrl: null })
        }
      })
    return () => {
      lookupSequence.current += 1
    }
  }, [lookupKey, lookupRevision, open, sourceKey, webOnly])

  useEffect(() => {
    setAttachWorkspace(false)
    setConfirmRevoke(false)
    setWorkspaceError('')
  }, [sourceKey, open])

  // Why: out-of-process <webview> and <iframe> clicks bypass Radix's document pointerdown outside-dismiss.
  useEffect(() => {
    if (!open || busy) {
      return
    }
    dismissedByExternalFocusRef.current = false
    const isEmbeddedPageElement = (target: EventTarget | null): boolean =>
      target instanceof HTMLElement && (target.tagName === 'WEBVIEW' || target.tagName === 'IFRAME')
    const dismiss = (): void => {
      dismissedByExternalFocusRef.current = true
      setOpen(false)
    }
    const handleWindowBlur = (): void => {
      if (isEmbeddedPageElement(document.activeElement)) {
        dismiss()
      }
    }
    const handleFocusIn = (event: FocusEvent): void => {
      if (isEmbeddedPageElement(event.target)) {
        dismiss()
      }
    }
    window.addEventListener('blur', handleWindowBlur)
    document.addEventListener('focusin', handleFocusIn, true)
    return () => {
      window.removeEventListener('blur', handleWindowBlur)
      document.removeEventListener('focusin', handleFocusIn, true)
    }
  }, [busy, open, setOpen])

  const publish = async (): Promise<void> => {
    if (blocked || !signedIn || !sharingEnabled || webOnly) {
      return
    }
    setPublishing(true)
    try {
      const result = await publishArtifactFromSurface(
        createRequest,
        attachWorkspace && canAttachWorkspace
      )
      if (result) {
        if (lookupKey) {
          setLinkLookup({
            key: lookupKey,
            status: 'loaded',
            shareUrl: result.shareUrl,
            workspaceShared: currentLookup?.workspaceShared,
            workspaceCleanupPending: currentLookup?.workspaceCleanupPending,
            workspaceAttachPending: currentLookup?.workspaceAttachPending
          })
        }
        if (attachWorkspace && canAttachWorkspace && workspaceTarget) {
          await shareWorkspace(workspaceTarget)
        }
      }
    } finally {
      setPublishing(false)
    }
  }

  const shareWorkspace = async (target: ShareWorkspaceTarget | null): Promise<void> => {
    if (!lookupKey) {
      return
    }
    setWorkspaceError('')
    setPublishing(true)
    try {
      const result = await setSharedArtifactWorkspace(sourceKey, target)
      setLinkLookup({
        key: lookupKey,
        status: 'loaded',
        shareUrl: result.url,
        workspaceShared: result.workspaceShared,
        workspaceCleanupPending: result.workspaceCleanupPending,
        workspaceAttachPending: result.workspaceAttachPending
      })
      setAttachWorkspace(false)
      setConfirmRevoke(false)
    } catch (error) {
      if (error instanceof ShareLinkError && error.code === 'workspace-cleanup-pending') {
        setLookupRevision((current) => current + 1)
      } else {
        setWorkspaceError(
          target
            ? t(
                'components.artifacts.workspace.attachFailed',
                'The artifact was shared, but the workspace could not be attached. Try again.'
              )
            : t(
                'components.artifacts.workspace.revokeFailed',
                'Could not revoke workspace access. Try again.'
              )
        )
      }
    } finally {
      setPublishing(false)
    }
  }

  const openArtifactsSettings = (): void => {
    setOpen(false)
    openSettingsTarget({ pane: 'artifacts', repoId: null })
    openSettingsPage()
  }

  const label = t('auto.components.artifacts.ArtifactPublishButton.a4a49da6af', 'Share as artifact')
  return (
    <Popover open={open} onOpenChange={(nextOpen) => !busy && setOpen(nextOpen)}>
      {anchorRef ? (
        <PopoverAnchor
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: DOM refs are transiently null before mount, though Radix's virtualRef type omits that lifecycle state.
          virtualRef={anchorRef as RefObject<HTMLButtonElement>}
        />
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant={variant}
                size={size}
                className={cn('shrink-0', className)}
                disabled={blocked}
                aria-label={label}
              >
                {publishing ? <Loader2 className="animate-spin" /> : <Share2 />}
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {label}
          </TooltipContent>
        </Tooltip>
      )}

      <PopoverContent
        ref={popoverContentRef}
        tabIndex={-1}
        align="end"
        sideOffset={6}
        className="w-80 p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          popoverContentRef.current?.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => {
          if (dismissedByExternalFocusRef.current) {
            dismissedByExternalFocusRef.current = false
            event.preventDefault()
            return
          }
          if (!anchorRef) {
            return
          }
          event.preventDefault()
          anchorRef.current?.focus({ preventScroll: true })
        }}
      >
        <div className="space-y-1 border-b border-border/60 px-4 py-3.5">
          <h3 className="text-sm font-semibold">
            {t('auto.components.artifacts.ArtifactPublishButton.confirmTitle', 'Share as artifact')}
          </h3>
          <p className="text-xs leading-5 text-muted-foreground">
            {webOnly
              ? t(
                  'auto.components.artifacts.ArtifactPublishButton.webOnly',
                  'Desktop only. Open this file on the host device to share it.'
                )
              : publishedLink
                ? t(
                    'auto.components.artifacts.ArtifactPublishButton.publishedDescription',
                    'Anyone with this link can view the shared file.'
                  )
                : t(
                    'auto.components.artifacts.ArtifactPublishButton.confirmDescription',
                    'This publishes the current file at a link anyone with the URL can view.'
                  )}
          </p>
        </div>

        {webOnly ? null : (
          <div className="space-y-3 p-4">
            {canAttachWorkspace &&
            !checkingLink &&
            !workspaceShared &&
            currentLookup?.status !== 'error' ? (
              <div className="flex items-start gap-2">
                <Checkbox
                  id={attachId}
                  checked={attachWorkspace}
                  disabled={busy}
                  onCheckedChange={(checked) => setAttachWorkspace(checked === true)}
                />
                <label htmlFor={attachId} className="space-y-0.5 text-xs">
                  <span className="block font-medium">
                    {t('components.artifacts.workspace.attach', 'Attach workspace access')}
                  </span>
                  <span className="block leading-4 text-muted-foreground">
                    {t(
                      'components.artifacts.workspace.access',
                      'Anyone who can open the artifact link will have full access to this host.'
                    )}
                  </span>
                </label>
              </div>
            ) : null}
            {workspaceError ||
            currentLookup?.workspaceCleanupPending ||
            currentLookup?.workspaceAttachPending ? (
              <p role="alert" className="text-xs text-destructive">
                {workspaceError ||
                  (currentLookup?.workspaceCleanupPending
                    ? t(
                        'components.artifacts.workspace.cleanupPending',
                        'Host access was revoked. Try again to remove the workspace entry from the artifact.'
                      )
                    : t(
                        'components.artifacts.workspace.attachPending',
                        'Workspace sharing could not be confirmed. Try again or revoke workspace access.'
                      ))}
              </p>
            ) : null}
            {workspaceShared || currentLookup?.workspaceAttachPending ? (
              <div className="space-y-2">
                {confirmRevoke ? (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                      {t(
                        'components.artifacts.workspace.revokeDescription',
                        'This disconnects access granted through this artifact. The artifact will stay available.'
                      )}
                    </p>
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        disabled={busy}
                        onClick={() => setConfirmRevoke(false)}
                      >
                        {t('common.cancel', 'Cancel')}
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="xs"
                        disabled={busy}
                        onClick={() => void shareWorkspace(null)}
                      >
                        {t('auto.components.settings.RuntimeAccessGrantList.revoke', 'Revoke')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full"
                    disabled={busy}
                    onClick={() => setConfirmRevoke(true)}
                  >
                    {t('components.artifacts.workspace.revoke', 'Revoke workspace access')}
                  </Button>
                )}
              </div>
            ) : null}
            {!signedIn ? (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-medium">
                    {t(
                      'auto.components.artifacts.ArtifactPublishButton.accountTitle',
                      'Orca account'
                    )}
                  </p>
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    {t(
                      'auto.components.artifacts.ArtifactPublishButton.accountDescription',
                      'Sign in to create and manage this link.'
                    )}
                  </p>
                </div>
                <OrcaSignInButton
                  variant="outline"
                  size="xs"
                  disabled={authStatus?.configured !== true}
                >
                  {authStatus?.state === 'reconnect-required'
                    ? t(
                        'auto.components.artifacts.ArtifactPublishButton.signInAgain',
                        'Sign in again'
                      )
                    : t('auto.components.artifacts.ArtifactPublishButton.signIn', 'Sign in')}
                </OrcaSignInButton>
              </div>
            ) : null}
            {!signedIn ? <OrcaSignInWaitNotice /> : null}

            {!sharingEnabled ? (
              <div className={cn('space-y-2', !signedIn && 'border-t border-border/60 pt-3')}>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium">
                    {teamBlocked
                      ? t(
                          'settings.artifacts.teamDisabled',
                          'Artifact sharing is turned off by your team.'
                        )
                      : t(
                          'auto.components.artifacts.ArtifactPublishButton.publishingOffTitle',
                          'Artifact sharing is off'
                        )}
                  </p>
                  {!teamBlocked && (
                    <p className="text-[11px] leading-4 text-muted-foreground">
                      {t(
                        'auto.components.artifacts.ArtifactPublishButton.publishingOffDescription',
                        'Learn about public links and enable sharing in Settings.'
                      )}
                    </p>
                  )}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={openArtifactsSettings}
                >
                  {t(
                    'auto.components.artifacts.ArtifactPublishButton.openSettings',
                    'Open Artifacts settings'
                  )}
                  <ArrowRight />
                </Button>
              </div>
            ) : null}

            {checkingLink ? (
              <div className="flex items-center justify-center gap-2 py-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                {t(
                  'auto.components.artifacts.ArtifactPublishButton.checkingLink',
                  'Checking for an existing link…'
                )}
              </div>
            ) : currentLookup?.status === 'error' ? (
              <div className="space-y-2">
                <p className="text-xs leading-5 text-muted-foreground">
                  {t(
                    'auto.components.artifacts.ArtifactPublishButton.checkFailed',
                    'Could not check for an existing link.'
                  )}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => setLookupRevision((current) => current + 1)}
                >
                  {t('auto.components.artifacts.ArtifactPublishButton.tryAgain', 'Try again')}
                </Button>
              </div>
            ) : publishedLink ? (
              <ArtifactPublishedLinkPanel
                key={publishedLink}
                shareUrl={publishedLink}
                publishing={publishing}
                sharingEnabled={sharingEnabled}
                onUpdate={() => void publish()}
              />
            ) : (
              <Button
                type="button"
                size="sm"
                className="w-full"
                disabled={!signedIn || !sharingEnabled || busy}
                onClick={() => void publish()}
              >
                {publishing ? <Loader2 className="animate-spin" /> : <Share2 />}
                {publishing
                  ? t('auto.components.artifacts.ArtifactPublishButton.sharing', 'Sharing…')
                  : t(
                      'auto.components.artifacts.ArtifactPublishButton.sharePublicLink',
                      'Generate link'
                    )}
              </Button>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

import {
  agentMenuRowReady,
  agentMenuRowSupportsChat
} from '../../../../../shared/agent-launch/picker/agent-launch-picker-rows'
import { ownBotHost } from '@/lib/bot-hosts'
import { useBotsEnabled } from '@/lib/bot-catalog'
import { useBotAgentMenu } from '../../bots/use-bot-agent-choices'
import { openMonicaSupport } from '@/workbench/improvement/open-monica-support'
import { DiscordIcon } from '../../icons/DiscordIcon'
import React, { useState } from 'react'
import {
  BookOpen,
  Bug,
  Compass,
  ExternalLink,
  Github,
  Info,
  Keyboard,
  Loader2,
  MessageSquareText,
  RefreshCw,
  RotateCw,
  School,
  ScrollText
} from 'lucide-react'
import { toast } from 'sonner'
import logo from '../../../../../../resources/logo.svg'
import { useAppStore } from '@/store/index'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useMountedRef } from '@/hooks/useMountedRef'
import { showOnboardingFromRenderer } from '../../onboarding/show-onboarding-event'
import { SetupGuideProgressRing } from '../../setup-guide/SetupGuideProgressRing'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import type * as SidebarFeedbackDialogModule from '../sidebar-feedback/SidebarFeedbackDialog'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import {
  getUpdateCheckClickOptions,
  getUpdateCheckHint
} from '@/app-shell/updates/update-check-click-options'
import { openHelpLink } from './help-link-open'
import { WORKBENCH_HELP_LINKS } from '@/workbench/help-links'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'

const DOCS_URL = 'https://orca.dev/docs'
const CHANGELOG_URL = 'https://orca.dev/changelog'
const GITHUB_URL = 'https://github.com/stablyai/orca'
const DISCORD_URL = 'https://discord.gg/fzjDKHxv8Q'
const X_URL = 'https://x.com/orca_build'
const NO_UPDATE_CHECK_MODIFIERS = {
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false
}

function XIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-3.5 fill-current">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  )
}

function ExternalMenuItem({
  label,
  url,
  icon
}: {
  label: string
  url: string
  icon: React.ReactNode
}): React.JSX.Element {
  return (
    <DropdownMenuItem onSelect={() => openHelpLink(url)}>
      {icon}
      {label}
      <ExternalLink className="ml-auto size-3 text-muted-foreground" />
    </DropdownMenuItem>
  )
}

const LazyMilestonesMenuItem = lazyWithRetry(
  () => import('./HelpMenuItems').then((module) => ({ default: module.MilestonesMenuItemContent })),
  { reloadKey: 'milestones-menu-item' }
)

export type SetupMilestones = { done: number; total: number }

/** Help's Milestones row (opens the setup guide). `badge` shows done/total as text (the rail's account menu). */
export function MilestonesMenuItem({
  milestones,
  progress = 'ring'
}: {
  milestones: SetupMilestones
  progress?: 'ring' | 'badge'
}): React.JSX.Element {
  return (
    <React.Suspense fallback={null}>
      <LazyMilestonesMenuItem milestones={milestones} progress={progress} />
    </React.Suspense>
  )
}

/** Shared Help actions for the standalone menu and the More submenu. */
export type HelpMenuController = {
  items: React.ReactNode
  handleMenuOpenChange: (open: boolean) => void
}

export type HelpMenuDividers = 'default' | 'grouped'

export function useHelpMenuController(
  milestones: SetupMilestones | null,
  dividers: HelpMenuDividers = 'default'
): HelpMenuController {
  const t = useTranslate()
  const isBW = isWorkbenchShell()
  const showWorkbenchDesktopHelp = isBW && !isWebClientLocation()
  const botsEnabled = useBotsEnabled()
  const [helpOpen, setHelpOpen] = useState(false)
  const { model, choices } = useBotAgentMenu(
    ownBotHost().hostId,
    showWorkbenchDesktopHelp && botsEnabled && helpOpen
  )
  const preferred = useAppStore((s) => s.settings?.defaultTuiAgent)
  const ready = choices.filter(
    (agent) =>
      model.state === 'settled' &&
      model.rows.some(
        (row) => row.agent === agent && agentMenuRowSupportsChat(row) && agentMenuRowReady(row)
      )
  )
  const supportAgent = ready.find((agent) => agent === preferred) ?? ready[0]
  const openModal = useAppStore((s) => s.openModal)
  const openSettingsPage = useAppStore((s) => s.openSettingsPage)
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const updateStatus = useAppStore((s) => s.updateStatus)
  const [isRestartingOrca, setIsRestartingOrca] = useState(false)
  const lastShowOnboardingAtRef = React.useRef(0)
  const updateCheckModifiersRef = React.useRef(NO_UPDATE_CHECK_MODIFIERS)
  const mountedRef = useMountedRef()
  const updateCheckHint = getUpdateCheckHint()

  const handleMenuOpenChange = (open: boolean): void => {
    setHelpOpen(open)
    updateCheckModifiersRef.current = NO_UPDATE_CHECK_MODIFIERS
    if (open) {
      // Warm while users read the menu so feedback is loaded before selection.
      void import('../sidebar-feedback/SidebarFeedbackDialog').catch(() => {})
    }
  }

  const handleShowOnboarding = (): void => {
    const now = Date.now()
    if (now - lastShowOnboardingAtRef.current < 500) {
      return
    }
    lastShowOnboardingAtRef.current = now
    void showOnboardingFromRenderer()
  }

  const handleRestartOrca = (): void => {
    if (isRestartingOrca) {
      return
    }
    setIsRestartingOrca(true)
    toast.info(
      isBW
        ? t('guidance.restarting', 'Restarting BW…')
        : t('auto.components.sidebar.SidebarSettingsHelpMenu.5161eef55d', 'Restarting Orca…')
    )
    void window.api.app.restart().catch((error) => {
      if (mountedRef.current) {
        setIsRestartingOrca(false)
        toast.error(
          isBW
            ? t('guidance.restartFailed', "Couldn't restart BW.")
            : t(
                'auto.components.sidebar.SidebarSettingsHelpMenu.4e8f5710d3',
                "Couldn't restart Orca."
              ),
          {
            description: error instanceof Error ? error.message : undefined
          }
        )
      }
    })
  }

  const openShortcutsSettings = (): void => {
    openSettingsTarget({ pane: 'shortcuts', repoId: null })
    openSettingsPage()
  }

  const handleCheckForUpdatesPointerDown = (event: React.PointerEvent): void => {
    updateCheckModifiersRef.current = {
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey
    }
  }

  const handleCheckForUpdates = (): void => {
    const modifiers = updateCheckModifiersRef.current
    updateCheckModifiersRef.current = NO_UPDATE_CHECK_MODIFIERS
    void window.api.updater.check(getUpdateCheckClickOptions(modifiers))
  }

  const openMilestones = (): void => {
    openModal('setup-guide', { telemetrySource: 'help_menu' })
  }

  return {
    items: (
      <>
        {isBW ? (
          <>
            {showWorkbenchDesktopHelp && (
              <DropdownMenuItem
                disabled={!botsEnabled || model.state === 'loading'}
                onSelect={() => {
                  void openMonicaSupport(supportAgent)
                    .then((warning) => {
                      if (warning) {
                        toast.warning(warning)
                      }
                    })
                    .catch((error: unknown) => {
                      toast.error(t('guidance.monicaOpenFailed', 'Could not open Monica'), {
                        description: error instanceof Error ? error.message : undefined
                      })
                    })
                }}
              >
                <MessageSquareText className="size-3.5" />
                {t('guidance.askMonica', 'Ask Monica')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={openMilestones}>
              <School className="size-3.5" />
              {t('guidance.gettingStarted', 'Getting Started with BW')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openModal('feature-wall', { source: 'help_menu' })}>
              <Compass className="size-3.5" />
              {t('guidance.explore', 'Explore BW')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem onSelect={openShortcutsSettings}>
          <Keyboard className="size-3.5" />
          {t('auto.components.sidebar.SidebarSettingsHelpMenu.e565171a7c', 'Keyboard Shortcuts')}
        </DropdownMenuItem>
        {dividers === 'default' ? <DropdownMenuSeparator /> : null}
        {isBW && !showWorkbenchDesktopHelp ? (
          <DropdownMenuItem disabled>
            <MessageSquareText className="size-3.5" />
            {t('guidance.feedbackOnDesktop', 'To send feedback, open Help in the BW desktop app.')}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => openModal('feedback')}>
            <MessageSquareText className="size-3.5" />
            {t('auto.components.sidebar.SidebarSettingsHelpMenu.4cf5b868d7', 'Send Feedback')}
          </DropdownMenuItem>
        )}
        {showWorkbenchDesktopHelp && window.api.app.openCrashReport ? (
          <DropdownMenuItem onSelect={() => void window.api.app.openCrashReport?.()}>
            <Bug className="size-3.5" aria-hidden />
            {t('guidance.reportCrash', 'Report Crash')}
          </DropdownMenuItem>
        ) : null}
        {!isBW && milestones ? (
          <DropdownMenuItem onSelect={openMilestones}>
            <img
              src={logo}
              alt=""
              aria-hidden="true"
              className="size-3.5 object-contain invert opacity-55 dark:invert-0"
            />
            {t('auto.components.sidebar.SidebarSettingsHelpMenu.f8a2c91d4e', 'Milestones')}
            <SetupGuideProgressRing
              done={milestones.done}
              total={milestones.total}
              sizeClassName="size-4"
              className="ml-auto"
            />
          </DropdownMenuItem>
        ) : null}
        {!isBW ? (
          <DropdownMenuItem
            className="whitespace-nowrap"
            onClick={handleShowOnboarding}
            onSelect={handleShowOnboarding}
          >
            <School className="size-3.5" />
            {t('auto.components.sidebar.SidebarSettingsHelpMenu.b7e4d2a19c', 'Onboarding')}
          </DropdownMenuItem>
        ) : null}
        <ExternalMenuItem
          label={t('auto.components.sidebar.SidebarSettingsHelpMenu.cdc87f897e', 'Docs')}
          url={isBW ? WORKBENCH_HELP_LINKS.docs : DOCS_URL}
          icon={<BookOpen className="size-3.5" />}
        />
        <ExternalMenuItem
          label={t('auto.components.sidebar.SidebarSettingsHelpMenu.5f83d86d92', 'Changelog')}
          url={isBW ? WORKBENCH_HELP_LINKS.changelog : CHANGELOG_URL}
          icon={<ScrollText className="size-3.5" />}
        />
        {dividers === 'default' ? <DropdownMenuSeparator /> : null}
        {!isBW ? (
          <>
            <ExternalMenuItem
              label={t('auto.components.sidebar.SidebarSettingsHelpMenu.5687ab246a', 'GitHub')}
              url={GITHUB_URL}
              icon={<Github className="size-3.5" />}
            />
            <DropdownMenuItem onSelect={() => openHelpLink(DISCORD_URL)}>
              <DiscordIcon className="size-3.5" />
              {t('auto.components.sidebar.SidebarSettingsHelpMenu.eb9884e55b', 'Discord')}
              <ExternalLink className="ml-auto size-3 text-muted-foreground" />
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openHelpLink(X_URL)}>
              <XIcon />
              {t('auto.components.sidebar.SidebarSettingsHelpMenu.c4f8e1b72a', 'X')}
              <ExternalLink className="ml-auto size-3 text-muted-foreground" />
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : showWorkbenchDesktopHelp && window.api.app.showAbout ? (
          <DropdownMenuItem onSelect={() => void window.api.app.showAbout?.()}>
            <Info className="size-3.5" aria-hidden />
            {t('guidance.about', 'About BW')}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          disabled={updateStatus.state === 'checking' || updateStatus.state === 'downloading'}
          onPointerDown={handleCheckForUpdatesPointerDown}
          onSelect={handleCheckForUpdates}
          title={updateCheckHint}
        >
          {updateStatus.state === 'checking' ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <RefreshCw className="size-3.5" />
          )}
          {t('auto.components.sidebar.SidebarSettingsHelpMenu.29c56f30ee', 'Check for Updates')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={handleRestartOrca} disabled={isRestartingOrca}>
          <RotateCw className="size-3.5" />
          {isBW
            ? t('guidance.restart', 'Restart BW')
            : t('auto.components.sidebar.SidebarSettingsHelpMenu.ad3d3ed7f1', 'Restart Orca')}
        </DropdownMenuItem>
      </>
    ),
    handleMenuOpenChange
  }
}

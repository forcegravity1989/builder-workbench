import type { ComponentProps } from 'react'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { useTranslate } from '@/i18n/use-translate'
import { OnboardingInlineCommandTerminal } from '../../onboarding/OnboardingInlineCommandTerminal'
import { desktopSetupTerminalWorktreeId } from '../../../../../shared/workspace-setup/ephemeral-setup-terminal-worktree-id'

type IntegrationLoginTerminalProps = Pick<
  ComponentProps<typeof OnboardingInlineCommandTerminal>,
  'command' | 'title' | 'ariaLabel' | 'onCommandFinished' | 'onTerminalExit'
> & {
  worktreeId: string
  desktop: boolean
}

export function IntegrationLoginTerminal({
  desktop,
  worktreeId,
  ...props
}: IntegrationLoginTerminalProps): React.JSX.Element {
  const t = useTranslate()
  // The Windows PowerShell bootstrap emits the command completion used to re-check login.
  const shellOverride =
    desktop && getRendererAppPlatform() === 'win32' ? 'powershell.exe' : undefined
  return (
    <OnboardingInlineCommandTerminal
      {...props}
      description={t(
        'auto.components.settings.cli.source.control.integration.cards.pressEnterDescription',
        'Press Enter to run the command.'
      )}
      terminalTopMarginPx={8}
      worktreeId={desktop ? desktopSetupTerminalWorktreeId(worktreeId) : worktreeId}
      forceHostRuntime={desktop}
      shellOverride={shellOverride}
    />
  )
}

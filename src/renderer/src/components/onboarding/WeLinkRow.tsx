import { appStoreActions } from '@/store/actions'
import { Loader2, MessageSquare, Terminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { IntegrationStatusPill } from '@/components/integrations/presentation/integration-status-pill'
import { useLoginTerminal } from './use-login-terminal'
import { OnboardingInlineCommandTerminal } from './OnboardingInlineCommandTerminal'
import { translate } from '@/i18n/i18n'
import { useCliInstall } from '@/components/settings/cli-install-action'
import { useIsLocalCliScope } from '@/components/settings/use-local-cli-scope'
import { formatBwCliInstallCommandLines } from '../../../../shared/bw-cli-install-commands'

// Why (BW #856): the first-launch wizard only carried CodeHub and GitHub rows,
// while the setup checklist and Settings already guide WeLink (#628 / #323).
// The row mirrors CodeHubRow so the wizard reads as one family, reusing the
// same preflight readback, app-run install and inline login terminal. WeLink
// stays optional — it never gates task or review sources (spec I14).
type WeLinkSetupState =
  | 'checking'
  | 'unavailable'
  | 'connected'
  | 'not-installed'
  | 'not-authenticated'

export function getWeLinkSetupState(
  status: ReturnType<typeof useAppStore.getState>['preflightStatus'],
  loading: boolean
): WeLinkSetupState {
  if (loading || !status) {
    return 'checking'
  }
  // Why: older remote agent host payloads carry no welink field at all.
  if (!status.welink) {
    return 'unavailable'
  }
  if (!status.welink.installed) {
    return 'not-installed'
  }
  return status.welink.authenticated ? 'connected' : 'not-authenticated'
}

export function WeLinkRow({
  firstLaunch = false
}: { firstLaunch?: boolean } = {}): React.JSX.Element {
  const preflightStatus = useAppStore((s) => s.preflightStatus)
  const preflightStatusLoading = useAppStore((s) => s.preflightStatusLoading)
  const refreshPreflightStatus = appStoreActions.refreshPreflightStatus
  const { installing, startInstall } = useCliInstall('welink')
  const isLocalScope = useIsLocalCliScope()

  const state = getWeLinkSetupState(preflightStatus, preflightStatusLoading)
  const login = useLoginTerminal(state)

  return (
    <div className="rounded-xl border border-border bg-muted/20">
      <div className="flex items-start gap-4 p-5">
        <div className="flex items-start gap-4 flex-1 min-w-0">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground">
            <MessageSquare className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] font-semibold leading-tight text-foreground">
                {translate('auto.components.onboarding.IntegrationsStep.welink_name', 'WeLink')}
              </h3>
              <span className="text-[12px] text-muted-foreground">
                {translate(
                  'auto.components.onboarding.IntegrationsStep.welink_optional',
                  '(optional)'
                )}
              </span>
              {state === 'connected' ? (
                <IntegrationStatusPill tone="connected">
                  {translate('auto.components.onboarding.IntegrationsStep.c91a5782f1', 'Connected')}
                </IntegrationStatusPill>
              ) : state === 'not-installed' ? (
                <IntegrationStatusPill tone="attention">
                  {translate(
                    'auto.components.onboarding.IntegrationsStep.5c115cb713',
                    'CLI not installed'
                  )}
                </IntegrationStatusPill>
              ) : state === 'not-authenticated' ? (
                <IntegrationStatusPill tone="attention">
                  {translate(
                    'auto.components.onboarding.IntegrationsStep.8405043962',
                    'Sign in needed'
                  )}
                </IntegrationStatusPill>
              ) : state === 'unavailable' ? (
                <IntegrationStatusPill tone="neutral">
                  {translate(
                    'auto.components.settings.cli.source.control.integration.cards.statusUnavailable',
                    'Unavailable'
                  )}
                </IntegrationStatusPill>
              ) : (
                <IntegrationStatusPill tone="neutral">
                  {translate('auto.components.onboarding.IntegrationsStep.c1547656f0', 'Checking…')}
                </IntegrationStatusPill>
              )}
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
              {translate(
                'auto.components.onboarding.IntegrationsStep.welink_description',
                'Send reports and diagnostics to the WeLink feedback space.'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {state === 'unavailable' ? (
            <span className="text-xs text-muted-foreground">
              {translate(
                'auto.components.onboarding.IntegrationsStep.welink_unavailable',
                'welink-cli status is not available in this runtime yet.'
              )}
            </span>
          ) : null}
          {state === 'not-installed' && isLocalScope ? (
            <Button variant="outline" size="sm" disabled={installing} onClick={startInstall}>
              {installing ? <Loader2 className="size-3.5 mr-1.5 animate-spin" /> : null}
              {translate(
                'auto.components.onboarding.IntegrationsStep.welink_install_button',
                'Install WeLink CLI'
              )}
            </Button>
          ) : null}
          {state === 'not-authenticated' && isLocalScope ? (
            <Button variant="outline" size="sm" onClick={login.start}>
              <Terminal className="size-3.5" />
              {login.open && firstLaunch
                ? translate('components.onboarding.firstLaunch.signInAgain', 'Sign in again')
                : login.open
                  ? translate(
                      'auto.components.onboarding.IntegrationsStep.0b4a7d23ab',
                      'Signing in'
                    )
                  : translate('auto.components.onboarding.IntegrationsStep.d6e5dba05a', 'Sign in')}
            </Button>
          ) : null}
          {state !== 'connected' ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void refreshPreflightStatus({ force: true })}
            >
              {translate('auto.components.onboarding.IntegrationsStep.80e3ce0bc9', 'Re-check')}
            </Button>
          ) : null}
        </div>
      </div>
      {!firstLaunch && state === 'not-installed' ? (
        <div className="px-5 pb-5">
          {/* Why: the displayed line is exactly what the app-run install
              executes (shared source of truth with the Settings cards). */}
          {formatBwCliInstallCommandLines('welink').map((line) => (
            <p key={line} className="break-all font-mono text-[11px] text-muted-foreground">
              {line}
            </p>
          ))}
        </div>
      ) : null}
      {/* Why: the login terminal lives outside the status ternary so a
          re-check's brief `checking` flip cannot unmount it mid-login (same
          user decision as the Settings cards, 2026-10-19); key makes a
          re-click start a fresh session, and OSC 133;D auto re-checks when
          the command ends. It unmounts once the login connects. */}
      {login.open ? (
        <div className="px-5 pb-5" data-welink-login={firstLaunch || undefined}>
          <OnboardingInlineCommandTerminal
            key={login.attempt}
            autoRun={firstLaunch}
            terminalHeightPx={firstLaunch ? 720 : undefined}
            command="welink-cli auth login"
            title={translate(
              'auto.components.onboarding.IntegrationsStep.welink_login_title',
              'WeLink login'
            )}
            ariaLabel={translate(
              'auto.components.onboarding.IntegrationsStep.welink_login_aria',
              'WeLink sign in command'
            )}
            description={
              firstLaunch
                ? undefined
                : translate(
                    'auto.components.onboarding.IntegrationsStep.welink_login_description',
                    'Press Enter to run WeLink CLI auth. WeLink re-checks automatically when the command finishes.'
                  )
            }
            worktreeId="onboarding-welink-login"
            onTerminalExit={login.close}
            onCommandFinished={() => void refreshPreflightStatus({ force: true })}
          />
        </div>
      ) : null}
    </div>
  )
}

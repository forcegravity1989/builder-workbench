import {
  AzureDevOpsIntegrationCard,
  GiteaIntegrationCard
} from '../../integrations/source-control/token-source-control-integration-cards'
import { BitbucketIntegrationCard } from '../../integrations/source-control/bitbucket-integration-card'
import {
  GitHubIntegrationCard,
  GitLabIntegrationCard
} from '../../integrations/source-control/cli-source-control-integration-cards'
import { JiraIntegrationCard } from '../../integrations/task-trackers/jira-integration-card'
import { LinearIntegrationCard } from '../../integrations/task-trackers/linear-integration-card'
import { IntegrationCardPresentationProvider } from '../../integrations/presentation/integration-card-presentation'
import { useIntegrationProviderStatusRefresh } from '../../../runtime/hosts/observations/use-integration-provider-status-refresh'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { INTEGRATION_SETTING_TARGET_IDS } from './integrations-search'
import { useTranslate } from '@/i18n/use-translate'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { SettingsHostScopeUnavailableNotice } from '../host-scope/SettingsHostScopePicker'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { WorkbenchIntegrationsPane } from './WorkbenchIntegrationsPane'
import {
  IntegrationsHostPreflightProvider,
  IntegrationsHostPreflightUnavailableNotice
} from '../../integrations/source-control/integrations-host-preflight'

// Flat presentation turns each provider into one row: -mx-4 cancels its inset, and inner rules are dropped so only rows divide.
function ProviderRow({
  id,
  children
}: {
  /** Search anchor; task-provider cards carry their own. */
  id?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div id={id} data-settings-row="" className="scroll-mt-6 [&_.border-t]:border-t-0 [&>*]:-mx-4">
      {children}
    </div>
  )
}

export function IntegrationsPane({
  hostScope
}: {
  /** Desktop only: the host picked at the top of Settings owns the checks. */
  hostScope?: SettingsHostScope
}): React.JSX.Element {
  if (isWorkbenchShell()) {
    return isWebClientLocation() ? (
      <HostedWorkbenchIntegrationsPane />
    ) : (
      <DesktopHostIntegrationsPane hostScope={hostScope} />
    )
  }
  return <OrcaIntegrationsPane />
}

// Why (BW #836 rework): the desktop cards read the host selected in Settings —
// this computer by default, or the server chosen in the Host menu. A removed
// server shows the shared notice instead of another host's credentials.
function DesktopHostIntegrationsPane({
  hostScope
}: {
  hostScope?: SettingsHostScope
}): React.JSX.Element {
  if (hostScope && !hostScope.available) {
    return <SettingsHostScopeUnavailableNotice />
  }
  const target = hostScope?.target ?? { kind: 'local' as const }
  return (
    <IntegrationsHostPreflightProvider
      key={runtimeTargetEnvironmentId(target) ?? 'local'}
      target={target}
    >
      <div className="space-y-4">
        <IntegrationsHostPreflightUnavailableNotice />
        <WorkbenchIntegrationsPane />
      </div>
    </IntegrationsHostPreflightProvider>
  )
}

function HostedWorkbenchIntegrationsPane(): React.JSX.Element {
  useIntegrationProviderStatusRefresh()
  return <WorkbenchIntegrationsPane />
}

function OrcaIntegrationsPane(): React.JSX.Element {
  const t = useTranslate()
  useIntegrationProviderStatusRefresh()

  return (
    <IntegrationCardPresentationProvider value="setup-guide">
      <div className="space-y-8">
        <SettingsGroup
          title={t('auto.components.settings.IntegrationsPane.298c65ecac', 'Review providers')}
          description={t(
            'auto.components.settings.IntegrationsPane.1683acbac4',
            'Connect the source hosts Orca can use for pull requests, merge requests, checks, and review status.'
          )}
        >
          <ProviderRow id={INTEGRATION_SETTING_TARGET_IDS.github}>
            <GitHubIntegrationCard />
          </ProviderRow>
          <ProviderRow id={INTEGRATION_SETTING_TARGET_IDS.gitlab}>
            <GitLabIntegrationCard />
          </ProviderRow>
          <ProviderRow id={INTEGRATION_SETTING_TARGET_IDS.bitbucket}>
            <BitbucketIntegrationCard />
          </ProviderRow>
          <ProviderRow id={INTEGRATION_SETTING_TARGET_IDS.azuredevops}>
            <AzureDevOpsIntegrationCard />
          </ProviderRow>
          <ProviderRow id={INTEGRATION_SETTING_TARGET_IDS.gitea}>
            <GiteaIntegrationCard />
          </ProviderRow>
        </SettingsGroup>

        <SettingsGroup
          title={t('auto.components.settings.IntegrationsPane.70e885705b', 'Task providers')}
          description={t(
            'auto.components.settings.IntegrationsPane.3ba07f933b',
            'Connect issue trackers Orca can use to browse tasks and start workspaces with linked context.'
          )}
        >
          <ProviderRow>
            <LinearIntegrationCard />
          </ProviderRow>
          <ProviderRow>
            <JiraIntegrationCard />
          </ProviderRow>
        </SettingsGroup>
      </div>
    </IntegrationCardPresentationProvider>
  )
}

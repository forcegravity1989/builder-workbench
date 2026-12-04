import { Terminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IntegrationStatusPill } from '@/components/integrations/presentation/integration-status-pill'
import { integrationStatusLabel } from '@/components/integrations/source-control/cli-source-control-integration-cards'
import { usePreflightCardStatuses } from '@/components/integrations/source-control/source-control-preflight-card-status'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'

/**
 * CodeHub as a task source in the Workbench shell: CodeHub issues and merge requests are read through
 * the internal `codehub-cli` integration, so this card only shows that CLI's connection state and
 * points at Settings → Integrations → CodeHub, where install, login and re-check live (#833, form a).
 */
export function TaskSourceCodeHubCard({
  onOpenIntegrations
}: {
  onOpenIntegrations: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { statuses, unavailable } = usePreflightCardStatuses('codehub')
  const status = unavailable ? 'unavailable' : statuses.codehubStatus
  const connected = status === 'connected'
  const checking = status === 'checking'
  return (
    <div className="flex flex-wrap items-start gap-3 py-3.5">
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-md border',
          connected
            ? 'border-foreground/15 bg-background/80'
            : 'border-border/60 bg-muted/40 text-muted-foreground'
        )}
      >
        <Terminal className="size-4" />
      </span>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-foreground">
            {t('auto.components.onboarding.IntegrationsStep.172af1b2c8', 'CodeHub')}
          </p>
          <IntegrationStatusPill
            tone={checking ? 'neutral' : connected ? 'connected' : 'attention'}
          >
            {checking
              ? t('auto.components.settings.TaskSourceProviderCard.statusChecking', 'Checking…')
              : integrationStatusLabel(status, t)}
          </IntegrationStatusPill>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'auto.components.onboarding.IntegrationsStep.6d4596cdf7',
            'Browse CodeHub issues and merge requests in the Tasks view without leaving Workbench'
          )}
        </p>
        {!connected && !checking ? (
          <p className="text-xs text-muted-foreground">
            {t(
              'auto.components.onboarding.IntegrationsStep.bw_codehub_setup_later_description',
              'You can connect or retry GitHub and CodeHub in Settings → Integrations.'
            )}
          </p>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onOpenIntegrations}>
          {t('auto.components.settings.TasksPane.openIntegrations', 'Integrations')}
        </Button>
      </div>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Check, Copy, ExternalLink, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IntegrationStatusPill } from '@/components/integrations/presentation/integration-status-pill'
import { useW3AccountStatus } from '@/components/settings/accounts/w3/use-w3-account-status'
import { getWeLinkSetupState } from '@/components/onboarding/WeLinkRow'
import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'
import { resolveTeamCollaborationError } from '../../../shared/team-collaboration-error'
import { ErrorDetails } from './error-feedback'
import { openW3AccountSettings, openWelinkIntegrationSettings } from './open-w3-account-settings'

/**
 * Compact dual-auth status bar that visibly separates:
 * 1. Client W3 login (used for OneBox group list discovery), and
 * 2. Local `welink-cli` auth (independent CLI session used to read/write team directories).
 */
export function TeamAuthStatusBar({
  hideCliAction = false,
  onNavigateAway
}: {
  /** Suppress the status-bar CLI CTA when an inline error alert already shows it. */
  hideCliAction?: boolean
  onNavigateAway?: () => void
}): React.JSX.Element {
  const w3 = useW3AccountStatus()
  const preflightStatus = useAppStore((state) => state.preflightStatus)
  const preflightStatusLoading = useAppStore((state) => state.preflightStatusLoading)
  const preflightStatusError = useAppStore((state) => state.preflightStatusError)

  useEffect(() => {
    if (!preflightStatus && !preflightStatusLoading) {
      void appStoreActions.refreshPreflightStatus()
    }
  }, [preflightStatus, preflightStatusLoading])

  const w3State = w3.status?.state
  const w3SignedIn = w3State === 'signed-in'
  const w3Checking = !w3.status || w3State === 'login-pending' || w3State === 'sync-pending'

  const cliState = preflightStatusError
    ? 'unavailable'
    : getWeLinkSetupState(preflightStatus, preflightStatusLoading)
  const cliConnected = cliState === 'connected'

  const handleOpenW3 = (): void => {
    onNavigateAway?.()
    openW3AccountSettings()
  }

  const handleOpenWelinkCli = (): void => {
    onNavigateAway?.()
    openWelinkIntegrationSettings()
  }

  if (w3SignedIn && cliConnected) {
    return (
      <div
        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5 text-xs"
        data-team-auth-status-bar="ready"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="font-medium text-foreground">客户端 W3</span>
            <IntegrationStatusPill tone="connected">已登录</IntegrationStatusPill>
          </span>
          <span className="text-muted-foreground" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="font-medium text-foreground">本机 welink-cli</span>
            <IntegrationStatusPill tone="connected">已鉴权</IntegrationStatusPill>
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          title="重新检查 welink-cli 状态"
          aria-label="重新检查 welink-cli 状态"
          disabled={preflightStatusLoading}
          onClick={() => void appStoreActions.refreshPreflightStatus({ force: true })}
        >
          <RefreshCw className={preflightStatusLoading ? 'size-3.5 animate-spin' : 'size-3.5'} />
        </Button>
      </div>
    )
  }

  return (
    <div
      className="grid grid-cols-1 gap-1.5 rounded-lg border border-border bg-muted/30 p-2 text-xs"
      data-team-auth-status-bar="attention"
    >
      <div className="flex min-w-0 items-center justify-between gap-2 rounded-md bg-background/80 px-2.5 py-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="shrink-0 font-medium text-foreground">客户端 W3</span>
          <IntegrationStatusPill
            tone={w3SignedIn ? 'connected' : w3Checking ? 'neutral' : 'attention'}
          >
            {w3SignedIn ? '已登录' : w3Checking ? '检查中' : '未登录'}
          </IntegrationStatusPill>
          {w3.status?.state === 'signed-in' && w3.status.identity?.displayName ? (
            <span className="truncate text-[11px] text-muted-foreground">
              {w3.status.identity.displayName}
            </span>
          ) : null}
        </div>
        {!w3SignedIn && !w3Checking ? (
          <Button type="button" variant="outline" size="sm" onClick={handleOpenW3}>
            登录 W3
          </Button>
        ) : null}
      </div>

      <div className="flex min-w-0 items-center justify-between gap-2 rounded-md bg-background/80 px-2.5 py-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="shrink-0 font-medium text-foreground">本机 welink-cli</span>
          <IntegrationStatusPill
            tone={cliConnected ? 'connected' : cliState === 'checking' ? 'neutral' : 'attention'}
          >
            {cliConnected
              ? '已鉴权'
              : cliState === 'checking'
                ? '检查中'
                : cliState === 'not-installed'
                  ? '未安装'
                  : cliState === 'unavailable'
                    ? '检查失败'
                    : '未登录'}
          </IntegrationStatusPill>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!hideCliAction && !cliConnected && cliState !== 'checking' ? (
            <Button type="button" variant="outline" size="sm" onClick={handleOpenWelinkCli}>
              {cliState === 'not-installed' ? '去安装' : '去登录'}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title="重新检查 welink-cli 状态"
            aria-label="重新检查 welink-cli 状态"
            disabled={preflightStatusLoading}
            onClick={() => void appStoreActions.refreshPreflightStatus({ force: true })}
          >
            <RefreshCw className={preflightStatusLoading ? 'size-3.5 animate-spin' : 'size-3.5'} />
          </Button>
        </div>
      </div>
    </div>
  )
}

export function TeamCollaborationErrorAlert({
  prefix,
  error,
  fallbackReason,
  onNavigateAway,
  onRetry
}: {
  prefix?: string
  error?: unknown
  fallbackReason: string
  onNavigateAway?: () => void
  onRetry?: () => void
}): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
  const resolved = resolveTeamCollaborationError(error)
  const primaryReason = resolved.reason ?? fallbackReason
  const showIntegrationAction = resolved.action === 'open-welink-integration'
  const showW3Action = resolved.action === 'open-w3-settings'

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const copyCliCommand = (): void => {
    if (resolved.cliCommand && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(resolved.cliCommand)
        .then(() => {
          setCopied(true)
          if (copyTimerRef.current !== null) {
            window.clearTimeout(copyTimerRef.current)
          }
          copyTimerRef.current = window.setTimeout(() => {
            setCopied(false)
            copyTimerRef.current = null
          }, 1_800)
        })
        .catch(() => {})
    }
  }

  return (
    <div
      className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"
      role="alert"
      data-team-error-kind={resolved.kind}
    >
      <div className="flex items-start gap-2">
        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p className="min-w-0 flex-1 leading-relaxed">
          {prefix ? `${prefix}` : null}
          {primaryReason}
        </p>
      </div>
      {(showIntegrationAction || showW3Action || resolved.cliCommand || onRetry) && (
        <div className="flex flex-wrap items-center gap-1.5 pl-6 text-foreground">
          {showIntegrationAction ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onNavigateAway?.()
                openWelinkIntegrationSettings()
              }}
            >
              <ExternalLink className="size-3.5" />
              前往「设置 → 集成」
            </Button>
          ) : null}
          {showW3Action ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onNavigateAway?.()
                openW3AccountSettings()
              }}
            >
              <ExternalLink className="size-3.5" />
              打开 W3 账户设置
            </Button>
          ) : null}
          {resolved.cliCommand ? (
            <Button type="button" variant="secondary" size="sm" onClick={copyCliCommand}>
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? '已复制命令' : `复制 ${resolved.cliCommand}`}
            </Button>
          ) : null}
          {onRetry && resolved.action === 'retry' ? (
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              <RefreshCw className="size-3.5" />
              重试
            </Button>
          ) : null}
        </div>
      )}
      {error != null && error !== '' ? (
        <ErrorDetails detail={error} className="pl-6 text-[11px] text-muted-foreground" />
      ) : null}
    </div>
  )
}

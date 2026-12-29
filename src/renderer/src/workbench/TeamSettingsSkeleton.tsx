import { AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { WelinkWaitState } from '../../../shared/team-settings-loading'
import type { TeamBinding } from './team-hosts'

export function WelinkTopProgressBar({ active }: { active: boolean }): React.JSX.Element | null {
  if (!active) {
    return null
  }
  return (
    <div
      className="wb-team-progress-track"
      role="progressbar"
      aria-label="正在与 WeLink 同步"
      aria-busy="true"
    >
      <div className="wb-team-progress-bar" />
    </div>
  )
}

export function WelinkSyncBanner({
  waitState,
  syncedNotice,
  errorNotice,
  retryLabel = '重试',
  onRetry
}: {
  waitState: WelinkWaitState | null
  syncedNotice: string | null
  errorNotice: string | null
  retryLabel?: string
  onRetry?: () => void
}): React.JSX.Element | null {
  if (waitState) {
    const stateAttr = waitState.phase === 'fast' ? 'syncing' : 'slow'
    return (
      <div
        className="wb-team-sync-banner"
        data-state={stateAttr}
        data-welink-phase={waitState.phase}
        role="status"
        aria-live="polite"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="wb-team-pulse-dot" data-tone={waitState.tone} aria-hidden="true" />
          <span className="truncate">{waitState.message}</span>
        </span>
        <span className="shrink-0 text-[11px] opacity-75">WeLink 同步中</span>
      </div>
    )
  }

  if (errorNotice) {
    return (
      <div className="wb-team-sync-banner" data-state="error" role="alert">
        <span className="flex min-w-0 items-center gap-2">
          <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="break-words">{errorNotice}</span>
        </span>
        {onRetry ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 shrink-0 px-2 text-xs text-current hover:bg-black/5 dark:hover:bg-white/10"
            onClick={onRetry}
          >
            <RefreshCw className="size-3" />
            {retryLabel}
          </Button>
        ) : null}
      </div>
    )
  }

  if (syncedNotice) {
    return (
      <div
        className="wb-team-sync-banner wb-team-fade-in"
        data-state="synced"
        role="status"
        aria-live="polite"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{syncedNotice}</span>
        </span>
      </div>
    )
  }

  return null
}

const SKELETON_MEMBER_ROWS = [
  { nameWidth: 'w-16', roleWidth: 'w-9', inputWidth: 'w-full' },
  { nameWidth: 'w-20', roleWidth: 'w-8', inputWidth: 'w-full' },
  { nameWidth: 'w-14', roleWidth: 'w-8', inputWidth: 'w-full' },
  { nameWidth: 'w-18', roleWidth: 'w-8', inputWidth: 'w-full' }
] as const

export function TeamSettingsSkeleton({
  binding,
  waitState
}: {
  binding: TeamBinding | null
  waitState: WelinkWaitState | null
}): React.JSX.Element {
  return (
    <div className="space-y-3" data-team-settings-skeleton aria-busy="true">
      {/* Top team identity bar: show known binding fields immediately, shimmer only unknown parts */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md border border-border px-2.5 py-1.5">
        {binding ? (
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
            {binding.name ? (
              <span className="truncate text-sm font-medium">{binding.name}</span>
            ) : (
              <span className="wb-team-shimmer h-4 w-28 rounded" />
            )}
            <dl className="flex flex-wrap gap-x-4 gap-y-1">
              <div className="flex items-baseline gap-1.5">
                <dt className="text-xs text-muted-foreground">团队群 ID</dt>
                <dd className="font-mono text-sm break-all">{binding.groupId}</dd>
              </div>
              <div className="flex items-baseline gap-1.5">
                <dt className="text-xs text-muted-foreground">群空间 ID</dt>
                <dd className="font-mono text-sm break-all">{binding.spaceId}</dd>
              </div>
            </dl>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <span className="wb-team-shimmer h-4 w-32 rounded" />
            <span className="wb-team-shimmer h-3.5 w-36 rounded" />
            <span className="wb-team-shimmer h-3.5 w-24 rounded" />
          </div>
        )}
        <span className="wb-team-shimmer h-7 w-20 rounded-md" aria-hidden="true" />
      </div>

      <WelinkSyncBanner waitState={waitState} syncedNotice={null} errorNotice={null} />

      {/* Members & Hosts table skeleton */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium">成员与主机</h3>
          <span className="wb-team-shimmer size-7 rounded-md" aria-hidden="true" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] table-fixed text-sm" aria-hidden="true">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-[190px] px-2 py-2 font-medium">成员</th>
                <th className="px-2 py-2 font-medium">主机与 Orca 地址</th>
              </tr>
            </thead>
            <tbody>
              {SKELETON_MEMBER_ROWS.map((row, index) => (
                <tr key={index} className="border-b border-border/60 last:border-b-0">
                  <td className="px-2 py-2.5 align-top">
                    <div className="flex items-center gap-2.5">
                      <span className="wb-team-shimmer size-8 shrink-0 rounded-full" />
                      <div className="space-y-1.5 pt-0.5">
                        <div className={`wb-team-shimmer h-3.5 rounded ${row.nameWidth}`} />
                        <div className={`wb-team-shimmer h-2.5 rounded ${row.roleWidth}`} />
                      </div>
                    </div>
                  </td>
                  <td className="px-2 py-2.5 align-top">
                    <div className={`wb-team-shimmer h-9 rounded-md ${row.inputWidth}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Team projects section skeleton */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium">团队项目</h3>
          <span className="wb-team-shimmer h-7 w-20 rounded-md" aria-hidden="true" />
        </div>
        <div className="space-y-2 py-1" aria-hidden="true">
          <div className="wb-team-shimmer h-4 w-52 rounded" />
          <div className="wb-team-shimmer h-3.5 w-72 rounded" />
        </div>
      </section>

      {/* Footer skeleton */}
      <div
        className="flex items-center justify-between border-t border-border pt-2"
        aria-hidden="true"
      >
        <span className="wb-team-shimmer h-8 w-28 rounded-md" />
        <span className="wb-team-shimmer h-9 w-32 rounded-md" />
      </div>
    </div>
  )
}

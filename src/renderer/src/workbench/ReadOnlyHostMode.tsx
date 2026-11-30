import { useEffect, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { getActiveWorkspaceOwnerTarget } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { useAppStore } from '@/store'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'

const EXPLANATION_SEEN_KEY = 'bw:read-only-host-mode-explained'
const ACTIVE_HOST_STATUS_REFRESH_MS = 30_000
let explainedInThisWindow = false

function claimFirstExplanation(): boolean {
  if (explainedInThisWindow) {
    return false
  }
  explainedInThisWindow = true
  try {
    if (window.localStorage.getItem(EXPLANATION_SEEN_KEY) === 'true') {
      return false
    }
    window.localStorage.setItem(EXPLANATION_SEEN_KEY, 'true')
  } catch {
    // A blocked profile store can still show the explanation once in the current window.
  }
  return true
}

export function ReadOnlyHostMode({
  leadingSpace
}: {
  leadingSpace: number
}): React.JSX.Element | null {
  const environmentId = useAppStore((state) => {
    const target = getActiveWorkspaceOwnerTarget(state)
    return target?.kind === 'environment' ? target.environmentId : null
  })
  return environmentId ? (
    <ActiveReadOnlyHostMode
      key={environmentId}
      environmentId={environmentId}
      leadingSpace={leadingSpace}
    />
  ) : null
}

function ActiveReadOnlyHostMode({
  environmentId,
  leadingSpace
}: {
  environmentId: string
  leadingSpace: number
}): React.JSX.Element | null {
  const [confirmedReadOnly, setConfirmedReadOnly] = useState(false)
  const hostName = useAppStore(
    (state) => state.runtimeEnvironments.find((host) => host.id === environmentId)?.name
  )
  const statusAccessMode = useRuntimeHostStatusSelector(
    environmentId,
    (entry) => entry?.status?.accessMode
  )
  const refreshStatus = useAppStore((state) => state.refreshRuntimeEnvironmentStatus)

  useEffect(() => {
    let active = true
    const refresh = (): void => {
      if (document.visibilityState === 'visible') {
        void refreshStatus(environmentId, undefined, {
          onVerifiedStatus: (status) => {
            if (active) {
              setConfirmedReadOnly(status.accessMode === 'team-read')
            }
          }
        }).then((verified) => {
          if (active && !verified) {
            setConfirmedReadOnly(false)
          }
        })
      }
    }
    refresh()
    window.addEventListener('focus', refresh)
    // Permissions can change on the host while this workspace stays in the foreground.
    const timer = window.setInterval(refresh, ACTIVE_HOST_STATUS_REFRESH_MS)
    return () => {
      active = false
      window.removeEventListener('focus', refresh)
      window.clearInterval(timer)
    }
  }, [environmentId, refreshStatus])

  return confirmedReadOnly && statusAccessMode === 'team-read' && hostName ? (
    <ReadOnlyHostModeLabel hostName={hostName} leadingSpace={leadingSpace} />
  ) : null
}

function ReadOnlyHostModeLabel({
  hostName,
  leadingSpace
}: {
  hostName: string
  leadingSpace: number
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (claimFirstExplanation()) {
        setOpen(true)
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [])

  return (
    <div
      data-workbench-read-only-host=""
      style={leadingSpace ? { paddingInlineStart: `calc(0.5rem + ${leadingSpace}px)` } : undefined}
      className="flex h-6 min-w-0 shrink-0 items-center gap-1.5 border-b border-border bg-tab-bar px-2 text-xs"
    >
      <span className="min-w-0 max-w-48 truncate text-muted-foreground" title={hostName}>
        {hostName}
      </span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="shrink-0 whitespace-nowrap rounded bg-muted px-1.5 text-xs leading-5 text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            aria-label={t(
              'workbench.readOnlyHost.showExplanation',
              'Read-only access to {{host}}',
              {
                host: hostName
              }
            )}
          >
            {t('workbench.readOnlyHost.label', 'Read-only')}
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="max-w-[calc(100vw-2rem)] space-y-2 text-sm"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <p>
            {t(
              'workbench.readOnlyHost.explanation',
              'You can view shared workspaces, files and sessions. This access does not allow editing files, creating workspaces, or sending input to the host.'
            )}
          </p>
          <p className="text-muted-foreground">
            {t(
              'workbench.readOnlyHost.requestAccess',
              'To make changes, ask the host owner for full access in Share this host.'
            )}
          </p>
        </PopoverContent>
      </Popover>
    </div>
  )
}

import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import React, { useCallback, useMemo, useRef, useState } from 'react'
import { MonitorSmartphone, Server } from 'lucide-react'
import { toast } from 'sonner'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { useAppStore } from '../../../store/index'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { getHostDisplayLabelOverrides } from '../../../../../shared/execution-host/host-setting-overrides'
import {
  isOwnedSshTargetId,
  toRuntimeExecutionHostId,
  toSshExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { buildExecutionHostRegistry } from '../../../../../shared/execution-host/execution-host-registry'
import { pickerExecutionHosts } from '../../../../../shared/execution-host/managed-orcad-execution-host'
import {
  isListedRemoteServer,
  runtimePairingRepairRoute
} from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { RuntimeHostStatusRow } from './RuntimeHostStatusRow'
import { moreSshHostsLabel } from './ssh-status-segment-copy'
import { SshHostFindPopover } from './SshHostFindPopover'
import { splitSshStatusMenuRows } from './ssh-status-menu-rows'
import { SshTargetStatusRow } from './SshTargetStatusRow'
import { TeamHostMenu } from '../../../workbench/TeamHostMenu'
import { useTeamBindings } from '../../../workbench/team-hosts'
import type { SshStatusMenuTarget } from './ssh-status-menu-rows'
import { useTeamHostLabels } from '../../../workbench/team-host-labels'
import { TeamHostRefreshMenuItem } from '../../../workbench/TeamHostRefreshMenuItem'
import { syncSshConfigTargetsPassively } from '../../../runtime/hosts/ssh/ssh-config-passive-sync'
import { connectRuntimeHostAndReloadProjects } from './runtime-environment-explicit-connect'
import {
  runtimeHostBlockedCopy,
  runtimeHostBlockedRecovery,
  runtimeHostConnectionDetail,
  runtimeHostStatusForOverall,
  sshStatusForOverall
} from './remote-host-connection-status'
import type { RuntimeHostBlockedRecovery } from './remote-host-connection-status'
import { runtimeHostConnectionStateForEntry } from '@/runtime/hosts/connections/runtime-host-connection-state'
import { isConnectedRuntimeHostState } from '../../../../../shared/remote-runtime/host-status/runtime-host-connection-state'
import { RuntimeRepairDialog } from '../../runtime-access/RuntimeRepairDialog'
import type { SshConnectionStatus } from '../../../../../shared/remote-runtime/ssh/ssh-types'
import { appStoreActions } from '@/store/actions'

export const SshStatusSegment = React.memo(function SshStatusSegment({
  variant = 'status-bar',
  railTooltipSide = 'right'
}: {
  variant?: 'status-bar' | 'rail'
  railTooltipSide?: 'top' | 'right'
} = {}): React.JSX.Element | null {
  const [hostSearch, setHostSearch] = useState('')
  const teams = useTeamBindings()
  const grouped = variant === 'rail' && teams.length > 0
  const rail = variant === 'rail'
  const t = useTranslate()
  const sshConnectionStates = useAppStore((s) => s.sshConnectionStates)
  const sshTargetLabels = useAppStore((s) => s.sshTargetLabels)
  const repos = useAppStore((s) => s.repos)
  const settings = useAppStore((s) => s.settings)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const runtimeStatusByEnvironmentId = useRuntimeStatusByEnvironmentId()
  const readRuntimeHostStatusSnapshots = appStoreActions.readRuntimeHostStatusSnapshots
  const hydrateRuntimeEnvironmentStatuses = appStoreActions.hydrateRuntimeEnvironmentStatuses
  const setActiveView = appStoreActions.setActiveView
  const openSettingsTarget = appStoreActions.openSettingsTarget
  const recordFeatureInteraction = appStoreActions.recordFeatureInteraction
  const [menuOpen, setMenuOpen] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const hasOpenedMenu = useLatchedOpen(menuOpen)
  const hasOpenedFind = useLatchedOpen(findOpen)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [repairTarget, setRepairTarget] = useState<{ id: string; label: string } | null>(null)

  const projectHostIds = useMemo(
    () => new Set(repos.flatMap((repo) => (repo.connectionId ? [repo.connectionId] : []))),
    [repos]
  )
  const hostLabelOverrides = useMemo(() => getHostDisplayLabelOverrides(settings), [settings])
  const teamLabels = useTeamHostLabels(runtimeEnvironments)
  const userManagedEnvironments = useMemo(
    () =>
      runtimeEnvironments.filter(isListedRemoteServer).map((environment) => {
        const name = teamLabels.get(environment.id)
        return name ? { ...environment, name } : environment
      }),
    [runtimeEnvironments, teamLabels]
  )
  // Why the registry: a managed server and its SSH host are one machine, shown on its active route.
  const visibleHosts = useMemo(
    () =>
      new Map(
        pickerExecutionHosts(
          buildExecutionHostRegistry({
            repos: [],
            settings,
            hostSource: 'configured-only',
            sshTargetLabels,
            sshConnectionStates,
            runtimeEnvironments: userManagedEnvironments,
            runtimeStatusByEnvironmentId,
            hostLabelOverrides
          })
        ).map((host) => [host.id, host])
      ),
    [
      hostLabelOverrides,
      runtimeStatusByEnvironmentId,
      settings,
      sshConnectionStates,
      sshTargetLabels,
      userManagedEnvironments
    ]
  )
  const targets = useMemo(
    () =>
      Array.from(sshTargetLabels.entries())
        // Hide runtime-owned per-workspace SSH targets from the user-managed host list.
        .filter(([id]) => !isOwnedSshTargetId(id) && visibleHosts.has(toSshExecutionHostId(id)))
        .map(([id, label]) => {
          const state = sshConnectionStates.get(id)
          return {
            id,
            label: visibleHosts.get(toSshExecutionHostId(id))?.label || label,
            status: state?.status ?? ('disconnected' satisfies SshConnectionStatus)
          }
        }),
    [sshConnectionStates, sshTargetLabels, visibleHosts]
  )
  const activeRuntimeEnvironmentId = settings?.activeRuntimeEnvironmentId
  const runtimeHostRows = useMemo(
    () =>
      userManagedEnvironments
        .filter((environment) => visibleHosts.has(toRuntimeExecutionHostId(environment.id)))
        .map((environment) => {
          const statusEntry = runtimeStatusByEnvironmentId.get(environment.id)
          const registryHost = visibleHosts.get(toRuntimeExecutionHostId(environment.id))
          // Why the registry's verdict: it is the same blocked reason the sidebar and Settings show.
          const blockedReason =
            registryHost?.health === 'blocked' ? registryHost.blockedReason : undefined
          const repairRoute = runtimePairingRepairRoute(environment)
          return {
            id: environment.id,
            label: registryHost?.label || environment.name || environment.id,
            blockedReason,
            blocked: blockedReason
              ? {
                  ...runtimeHostBlockedCopy(
                    blockedReason,
                    registryHost?.compatibility,
                    repairRoute,
                    t
                  ),
                  recovery: runtimeHostBlockedRecovery(blockedReason, repairRoute)
                }
              : null,
            snapshot: statusEntry?.snapshot,
            status: statusEntry?.status ?? null,
            active: activeRuntimeEnvironmentId === environment.id,
            remoteControl: statusEntry?.remoteControl ?? statusEntry?.status?.remoteControl ?? null,
            state:
              environment.reconnectOnLaunch === false &&
              !statusEntry?.status &&
              statusEntry?.snapshot?.transport !== 'connecting' &&
              statusEntry?.snapshot?.transport !== 'ready'
                ? ('disconnected' as const)
                : runtimeHostConnectionStateForEntry(statusEntry)
          }
        }),
    [
      activeRuntimeEnvironmentId,
      runtimeStatusByEnvironmentId,
      t,
      userManagedEnvironments,
      visibleHosts
    ]
  )
  // Host health is independent of active runtime selection; available remote servers remain online.
  const menuRows = useMemo(() => {
    if (!hasOpenedMenu) {
      return null
    }
    const connectedRuntimeHosts = runtimeHostRows.filter((host) =>
      isConnectedRuntimeHostState(host.state)
    )
    const inactiveRuntimeHosts = runtimeHostRows.filter(
      (host) => !isConnectedRuntimeHostState(host.state)
    )
    const {
      connected: connectedTargets,
      inactive: disconnectedTargets,
      hiddenIdleCount
    } = splitSshStatusMenuRows(targets, { projectHostIds })
    return {
      connectedRuntimeHosts,
      inactiveRuntimeHosts,
      connectedTargets,
      disconnectedTargets,
      hiddenIdleCount
    }
  }, [hasOpenedMenu, projectHostIds, runtimeHostRows, targets])
  const connectRuntimeHost = useCallback(
    async (environmentId: string): Promise<void> => {
      if (await connectRuntimeHostAndReloadProjects(environmentId)) {
        recordFeatureInteraction('ssh')
      }
    },
    [recordFeatureInteraction]
  )
  const disconnectRuntimeHost = useCallback(
    async (environmentId: string): Promise<void> => {
      try {
        await window.api.runtimeEnvironments.disconnect({ selector: environmentId })
        await readRuntimeHostStatusSnapshots()
        recordFeatureInteraction('ssh')
      } catch (err) {
        toast.error(
          readIpcErrorDetail(err) ??
            translate(
              'auto.components.status.bar.SshStatusSegment.runtime_disconnect_failed',
              'Disconnect failed'
            )
        )
      }
    },
    [recordFeatureInteraction, readRuntimeHostStatusSnapshots]
  )

  if (!rail && targets.length === 0 && runtimeHostRows.length === 0) {
    return null
  }

  let connectedHostCount = 0
  for (const target of targets) {
    if (sshStatusForOverall(target.status) === 'connected') {
      connectedHostCount += 1
    }
  }
  for (const host of runtimeHostRows) {
    if (runtimeHostStatusForOverall(host.state, host.blockedReason) === 'connected') {
      connectedHostCount += 1
    }
  }
  const hasBlockedHost = runtimeHostRows.some(
    (host) => runtimeHostStatusForOverall(host.state, host.blockedReason) === 'blocked'
  )
  const hasConnectingHost =
    targets.some((target) => sshStatusForOverall(target.status) === 'connecting') ||
    runtimeHostRows.some(
      (host) => runtimeHostStatusForOverall(host.state, host.blockedReason) === 'connecting'
    )
  const openRecovery = (host: {
    id: string
    label: string
    blocked: { recovery: RuntimeHostBlockedRecovery | null } | null
  }): void => {
    // Why close first: the dialog must not open underneath the menu's focus trap.
    setMenuOpen(false)
    if (host.blocked?.recovery === 'open-settings') {
      const state = useAppStore.getState()
      state.openSettingsTarget({ pane: 'servers', repoId: null, sectionId: host.id })
      state.openSettingsPage()
      return
    }
    setRepairTarget({ id: host.id, label: host.label })
  }
  const triggerLabel = t(
    'auto.components.status.bar.SshStatusSegment.fdc57e9970',
    'Remote host connection status'
  )
  const renderHost = (host: (typeof runtimeHostRows)[number]) => (
    <RuntimeHostStatusRow
      compact={grouped}
      key={host.id}
      label={host.label}
      state={host.state}
      detail={runtimeHostConnectionDetail(host.remoteControl, t)}
      diagnostics={host.remoteControl}
      blocked={host.blocked}
      onConnect={() => connectRuntimeHost(host.id)}
      onDisconnect={() => disconnectRuntimeHost(host.id)}
      onRecover={() => openRecovery(host)}
    />
  )
  const renderTarget = (target: SshStatusMenuTarget) => (
    <SshTargetStatusRow
      key={target.id}
      targetId={target.id}
      label={target.label}
      status={target.status}
    />
  )
  const more = (count: number) =>
    count > 0 ? (
      <DropdownMenuItem onSelect={() => setFindOpen(true)}>
        {moreSshHostsLabel(count, t)}
      </DropdownMenuItem>
    ) : null
  const trigger = rail ? (
    <Button
      ref={triggerRef}
      type="button"
      variant="ghost-muted"
      size="icon-xs"
      className="relative"
      aria-label={triggerLabel}
    >
      <MonitorSmartphone className="size-3.5" aria-hidden />
      {hasBlockedHost || hasConnectingHost ? (
        <span
          aria-hidden
          className={`absolute top-0.5 right-0.5 size-1.5 rounded-full ${hasBlockedHost ? 'bg-destructive' : 'bg-status-warning'}`}
        />
      ) : null}
    </Button>
  ) : (
    <button
      ref={triggerRef}
      type="button"
      className="inline-flex shrink-0 items-center gap-1.5 cursor-pointer rounded px-1 py-0.5 text-muted-foreground hover:bg-accent/70"
      aria-label={triggerLabel}
    >
      <Server className="size-3" />
      <span className="text-2xs tabular-nums">{connectedHostCount}</span>
    </button>
  )
  return (
    <DropdownMenu
      open={menuOpen}
      onOpenChange={(open) => {
        setMenuOpen(open)
        if (!open) {
          setHostSearch('')
        }
        if (open) {
          void hydrateRuntimeEnvironmentStatuses()
          void syncSshConfigTargetsPassively()
          recordFeatureInteraction('ssh')
        }
      }}
    >
      {rail ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side={railTooltipSide} sideOffset={6}>
            {triggerLabel}
          </TooltipContent>
        </Tooltip>
      ) : (
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      )}
      {menuRows ? (
        <DropdownMenuContent
          side={rail ? 'right' : 'top'}
          align="start"
          sideOffset={8}
          className={
            grouped ? 'w-[min(392px,calc(100vw-1rem))]' : 'w-[min(20rem,calc(100vw-1rem))]'
          }
          onEscapeKeyDown={(event) => {
            if (grouped && hostSearch) {
              event.preventDefault()
              setHostSearch('')
            }
          }}
          onKeyDownCapture={(event) => {
            if (!grouped || event.key !== 'Tab') {
              return
            }
            const items = Array.from(
              event.currentTarget.querySelectorAll<HTMLElement>(
                'input,button:not(:disabled):not([aria-selected="false"]),[role="menuitem"]:not([aria-disabled="true"])'
              )
            )
            const index = event.target instanceof HTMLElement ? items.indexOf(event.target) : -1
            event.preventDefault()
            event.stopPropagation()
            items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length]?.focus()
          }}
          onCloseAutoFocus={(event) => {
            // Why: the host search takes focus as the menu closes; the trigger must not take it back.
            if (findOpen) {
              event.preventDefault()
            }
          }}
        >
          {grouped ? (
            <TeamHostMenu
              teams={teams}
              search={hostSearch}
              setSearch={setHostSearch}
              connected={menuRows.connectedRuntimeHosts}
              inactive={menuRows.inactiveRuntimeHosts}
              targets={targets}
              projectHostIds={projectHostIds}
              renderHost={renderHost}
              renderTarget={renderTarget}
              more={more}
            />
          ) : (
            <>
              <div className="px-2 pt-1.5 pb-1 text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                {t('auto.components.status.bar.SshStatusSegment.6e8a9a4242', 'Remote Hosts')}
              </div>
              <TeamHostRefreshMenuItem />
              {menuRows.connectedRuntimeHosts.map(renderHost)}
              {menuRows.connectedTargets.map(renderTarget)}
              {menuRows.inactiveRuntimeHosts.map(renderHost)}
              {menuRows.disconnectedTargets.map(renderTarget)}
              {more(menuRows.hiddenIdleCount)}
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              recordFeatureInteraction('ssh')
              openSettingsTarget({ pane: 'servers', repoId: null })
              setActiveView('settings')
            }}
          >
            {t('auto.components.status.bar.SshStatusSegment.3ad70e0365', 'Manage Remote Hosts…')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      ) : null}
      {hasOpenedFind ? (
        <SshHostFindPopover
          open={findOpen}
          onOpenChange={setFindOpen}
          targets={targets}
          anchorRef={triggerRef}
        />
      ) : null}
      {repairTarget && (
        <RuntimeRepairDialog
          open
          onOpenChange={(open) => !open && setRepairTarget(null)}
          environmentId={repairTarget.id}
          name={repairTarget.label}
        />
      )}
    </DropdownMenu>
  )
})

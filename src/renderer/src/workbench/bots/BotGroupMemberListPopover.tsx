import { useExecutionAccess } from '../use-execution-access'
import { useMemo, useState, useSyncExternalStore } from 'react'
import { ChevronRight, Users } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { botAgentLabel } from '@/components/bots/bot-presentation'
import { useBotHostLabels } from '@/components/bots/use-bot-host-label'
import { useBotPurposes } from '@/components/bots/use-bot-purposes'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab, useBots } from '@/lib/bot-catalog'
import { readLiveBotHostIds, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { cn } from '@/lib/class-names'
import { getTranslatedExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  resolveBotGroupMemberEntries,
  type BotGroupMemberEntry,
  type BotGroupMemberStatus
} from './bot-group-member-list'
import { useBotGroupCrossHostPerspective } from './use-bot-group-cross-host-perspective'

const STATUS_DOT_CLASS: Record<BotGroupMemberStatus, string> = {
  working: 'bg-emerald-500 animate-pulse',
  ready: 'bg-emerald-500/80',
  paused: 'bg-amber-500/80',
  offline: 'bg-muted-foreground/50'
}

export function BotGroupMemberListPopover({
  group,
  bots: providedBots,
  workingSessionIds,
  align = 'end',
  trigger,
  onManageMembers,
  manageDisabled = false
}: {
  group: BotGroup
  bots?: readonly Bot[]
  workingSessionIds?: ReadonlySet<string>
  align?: 'start' | 'center' | 'end'
  trigger: React.ReactNode
  onManageMembers?: () => void
  manageDisabled?: boolean
}): React.JSX.Element {
  const { denied } = useExecutionAccess()
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const catalogBots = useBots(providedBots === undefined)
  const bots = providedBots ?? catalogBots
  const liveHostIds = useSyncExternalStore(
    subscribeToBotChanges,
    readLiveBotHostIds,
    readLiveBotHostIds
  )
  const purposes = useBotPurposes(open)
  const { perspective } = useBotGroupCrossHostPerspective(
    group,
    group.hostId !== LOCAL_EXECUTION_HOST_ID
  )
  const memberHostIds = useMemo<ExecutionHostId[]>(
    () => [
      group.hostId,
      ...(group.remoteMembers ?? []).map(
        (member) =>
          perspective?.ownerEnvToViewerHost(member.environmentId) ??
          toRuntimeExecutionHostId(member.environmentId)
      )
    ],
    [group.hostId, group.remoteMembers, perspective]
  )
  const hostLabels = useBotHostLabels(memberHostIds)
  const entries = useMemo(
    () =>
      resolveBotGroupMemberEntries({
        group,
        bots,
        liveHostIds,
        workingSessionIds,
        purposes,
        hostLabels,
        resolveRemoteHostId: perspective?.ownerEnvToViewerHost
      }).filter((entry) => !denied.has(entry.hostId) || entry.bot?.teamVisibility === 'team'),
    [denied, group, bots, liveHostIds, workingSessionIds, purposes, hostLabels, perspective]
  )

  const statusLabel = (status: BotGroupMemberStatus): string => {
    switch (status) {
      case 'working':
        return t('bots.groups.memberList.statusWorking', 'Working')
      case 'paused':
        return t('bots.groups.memberList.statusPaused', 'Paused')
      case 'offline':
        return t('bots.groups.memberList.statusOffline', 'Offline')
      case 'ready':
        return t('bots.groups.memberList.statusReady', 'Ready')
    }
  }

  const hostText = (entry: BotGroupMemberEntry): string =>
    entry.hostId === LOCAL_EXECUTION_HOST_ID
      ? t('bots.groups.thisComputer', 'This computer')
      : (entry.hostLabel ?? getTranslatedExecutionHostLabel(entry.hostId, t))

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align={align}
        tone="panel"
        wheelScroll
        className="w-80"
        data-testid="bot-group-members-popover"
      >
        <div className="flex items-center justify-between border-b border-border/60 px-3 py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <Users className="size-3.5 shrink-0 text-muted-foreground" />
            <span
              className="truncate text-xs font-semibold text-foreground tabular-nums"
              data-testid="bot-group-members-count"
            >
              {t('bots.groups.panel.membersCount', 'Members {{count}}', { count: entries.length })}
            </span>
          </div>
        </div>

        <div
          className="scrollbar-sleek max-h-72 overflow-y-auto py-1"
          data-testid="bot-group-members-list"
        >
          {entries.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-muted-foreground">
              {t('bots.groups.panel.noMembers', 'No bots in this group')}
            </p>
          ) : (
            entries.map((entry) => {
              const metaParts = [hostText(entry), botAgentLabel(entry.agent)]
              if (entry.purpose) {
                metaParts.push(entry.purpose)
              }
              const content = (
                <>
                  <BotAvatar
                    bot={{
                      id: entry.botId,
                      hostId: entry.hostId,
                      name: entry.name,
                      avatar: entry.avatar,
                      avatarColor: entry.avatarColor,
                      avatarOutfit: entry.avatarOutfit
                    }}
                    className="size-7 shrink-0 rounded-full text-sm"
                  />
                  <span className="min-w-0 flex-1 text-left">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium leading-5 text-foreground">
                        {entry.name}
                      </span>
                      {entry.isDefaultResponder ? (
                        <span className="shrink-0 rounded bg-accent px-1 py-0.5 text-[10px] leading-none text-accent-foreground">
                          {t('bots.groups.memberList.defaultResponder', 'Default')}
                        </span>
                      ) : null}
                    </span>
                    <span className="block truncate text-xs leading-4 text-muted-foreground">
                      {metaParts.join(' · ')}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                      <span
                        className={cn('size-1.5 rounded-full', STATUS_DOT_CLASS[entry.status])}
                        aria-hidden
                      />
                      <span>{statusLabel(entry.status)}</span>
                    </span>
                    {entry.bot && !denied.has(entry.hostId) ? (
                      <ChevronRight
                        className="size-3.5 text-muted-foreground/60 transition-transform group-hover/member:translate-x-0.5"
                        aria-hidden
                      />
                    ) : null}
                  </span>
                </>
              )

              if (entry.bot && !denied.has(entry.hostId)) {
                const targetBot = entry.bot
                return (
                  <button
                    key={entry.key}
                    type="button"
                    data-testid="bot-group-member-item"
                    data-bot-id={entry.botId}
                    title={t('bots.groups.memberList.openBotHome', 'Open {{name}}', {
                      name: entry.name
                    })}
                    onClick={() => {
                      setOpen(false)
                      void openBotHomeTab(targetBot)
                    }}
                    className="group/member flex w-full items-center gap-2.5 px-3 py-2 transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
                  >
                    {content}
                  </button>
                )
              }

              return (
                <div
                  key={entry.key}
                  data-testid="bot-group-member-item"
                  data-bot-id={entry.botId}
                  className="flex w-full items-center gap-2.5 px-3 py-2 opacity-70"
                >
                  {content}
                </div>
              )
            })
          )}
        </div>

        {onManageMembers ? (
          <div className="border-t border-border/60 p-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={manageDisabled}
              data-testid="bot-group-members-manage-button"
              className="w-full justify-start"
              onClick={() => {
                setOpen(false)
                onManageMembers()
              }}
            >
              <Users className="size-3.5" />
              {t('bots.groups.manageMembersMenu', 'Manage members…')}
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

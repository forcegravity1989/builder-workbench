import { useExecutionAccess } from '../use-execution-access'
import { Suspense, useMemo, useState } from 'react'
import { ChevronDown, Users } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { mappedGroupMemberKeys, withMappedUnlistedMembers } from './bot-group-cross-host-save'
import { BotGroupFaces } from '@/components/bots/BotGroupFaces'
import type { BotGroupSession } from '@/components/bots/BotGroupSessionReader'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { botGroupFaces } from '../../../../shared/bots/bot-group-face-layout'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { BotGroupMemberListPopover } from './BotGroupMemberListPopover'
import { useBotGroupCrossHostPerspective } from './use-bot-group-cross-host-perspective'

const LazyBotGroupMembersDialog = lazy(() =>
  import('@/components/bots/BotGroupMembersDialog').then((module) => ({
    default: module.BotGroupMembersDialog
  }))
)

export function BotGroupChatMembersBar({
  group,
  roomName,
  bots,
  sessions
}: {
  group: BotGroup
  roomName?: string
  bots: readonly Bot[]
  sessions: ReadonlyMap<string, BotGroupSession>
}): React.JSX.Element {
  const t = useTranslate()
  const offline = useBotHostOffline(group.hostId)
  const [managing, setManaging] = useState(false)

  const workingSessionIds = useMemo(() => {
    const working = new Set<string>()
    for (const [sessionId, session] of sessions) {
      if (session.isWorking) {
        working.add(sessionId)
      }
    }
    return working
  }, [sessions])

  const { perspective } = useBotGroupCrossHostPerspective(
    group,
    group.hostId !== LOCAL_EXECUTION_HOST_ID
  )
  const { denied } = useExecutionAccess()
  const avatarBots = useMemo(() => {
    const all = withMappedUnlistedMembers(bots, group, perspective)
    const byKey = new Map(all.map((bot) => [botRefKey(bot), bot]))
    const keys = mappedGroupMemberKeys(group, perspective)
    return keys.flatMap((key) => {
      const bot = byKey.get(key)
      return bot && (!denied.has(bot.hostId) || bot.teamVisibility === 'team') ? [bot] : []
    })
  }, [bots, denied, group, perspective])

  const memberCount = avatarBots.length
  const label = t('bots.groups.memberList.triggerLabel', '{{count}} members', {
    count: memberCount,
    defaultValue_one: '{{count}} member'
  })

  return (
    <>
      <div
        className="flex shrink-0 items-center justify-between gap-3 border-b border-border/50 px-4 py-1.5"
        data-testid="bot-group-chat-header"
      >
        <div className="min-w-0 truncate text-xs font-medium text-foreground">
          {roomName ?? group.name}
        </div>
        <BotGroupMemberListPopover
          group={group}
          bots={bots}
          workingSessionIds={workingSessionIds}
          align="end"
          onManageMembers={() => setManaging(true)}
          manageDisabled={offline}
          trigger={
            <button
              type="button"
              data-testid="bot-group-chat-members-trigger"
              aria-label={t(
                'bots.groups.memberList.triggerAria',
                'View group members ({{count}})',
                {
                  count: memberCount
                }
              )}
              className="inline-flex shrink-0 items-center gap-2 rounded-md border border-border/60 bg-background/60 px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring data-[state=open]:bg-accent/70"
            >
              {avatarBots.length > 0 ? (
                <BotGroupFaces
                  faces={botGroupFaces(avatarBots, botRefKey)}
                  className="size-5"
                  slot={20}
                />
              ) : (
                <Users className="size-3.5 text-muted-foreground" />
              )}
              <span className="tabular-nums">{label}</span>
              <ChevronDown className="size-3 text-muted-foreground" aria-hidden />
            </button>
          }
        />
      </div>
      {managing ? (
        <Suspense fallback={null}>
          <LazyBotGroupMembersDialog group={group} onClose={() => setManaging(false)} />
        </Suspense>
      ) : null}
    </>
  )
}

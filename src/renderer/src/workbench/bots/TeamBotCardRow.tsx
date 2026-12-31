import type { Bot } from '../../../../shared/bot-types'
import { BotAvatar } from '@/components/bots/BotAvatar'
import type { BotDirectoryEntry } from '@/components/bots/bot-sidebar-entry-keys'
import { useBotHostLabel } from '@/components/bots/use-bot-host-label'
import { useRemoveBotFromThisComputer } from '@/components/bots/use-delete-bot'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { canRemoveBotFromThisComputer } from '@/lib/bot-catalog-snapshot'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { useTranslate } from '@/i18n/use-translate'

export function TeamBotCardDetail({ bot }: { bot: Bot }): React.JSX.Element {
  const host = useBotHostLabel(bot.hostId)
  return (
    <>
      团队 Bot · 只读
      {host ? (
        <>
          {' '}
          · <span>{host}</span>
        </>
      ) : null}
    </>
  )
}

/** A directory result can receive search focus, but has no workspace or management actions. */
export function TeamBotCardRow({
  entry,
  nameOrdinal
}: {
  entry: Extract<BotDirectoryEntry, { home: null }>
  nameOrdinal: number | null
}): React.JSX.Element {
  const t = useTranslate()
  const { bot } = entry
  const offline = useBotHostOffline(bot.hostId)
  const removeLocal = useRemoveBotFromThisComputer(bot)
  const row = (
    <div data-bot-sidebar-entry={entry.id} className={offline ? 'opacity-60' : undefined}>
      <div data-worktree-card-surface="" className="flex items-center gap-2 px-1.5 py-1.5">
        <BotAvatar bot={bot} className="size-8 shrink-0 rounded-md text-sm" />
        <div className="min-w-0">
          <div className="flex items-center gap-1 text-sm font-medium">
            <span
              data-worktree-title-inline-rename=""
              tabIndex={-1}
              className="truncate rounded-sm focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              {bot.name}
            </span>
            {nameOrdinal ? (
              <span
                className="shrink-0 rounded bg-muted px-1 text-3xs leading-4 font-medium text-muted-foreground tabular-nums"
                title={t('bots.row.sameNameHint', 'Numbered because another bot shares this name')}
              >
                {nameOrdinal}
              </span>
            ) : null}
            {offline ? (
              <span className="shrink-0 text-xs text-muted-foreground">
                {t('bots.offline', 'Offline')}
              </span>
            ) : bot.paused ? (
              <span className="shrink-0 text-xs text-muted-foreground">
                {t('bots.row.paused', 'Paused')}
              </span>
            ) : null}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            <TeamBotCardDetail bot={bot} />
          </div>
        </div>
      </div>
    </div>
  )
  if (!offline || !canRemoveBotFromThisComputer(bot.hostId)) {
    return row
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => void removeLocal()}>
          {t('bots.row.removeLocal', 'Remove from this computer')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

import type { Bot } from '../../../../shared/bot-types'
import type { PairedServerAskCard } from '../../../../shared/rpc-contract/paired-server-asks-params'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { openOrchestrationDispatch } from '@/lib/agent-session/open/open-agent-message-sender'
import { openBotChat } from '@/lib/bot-catalog'
import { openBotSession } from './bot-session-open'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { WorktreeHostContextBadge } from '@/components/sidebar/workspace-card/host/WorktreeHostContextBadge'
import { NeedRow } from './BotNeedRow'

/** A paired server's prompt as Needs you names it; an older host's card names who asks. */
export function pairedAskTitle(t: Translate, bot: Bot, card: PairedServerAskCard): string {
  const server = card.serverName || t('bots.needs.pairedAskThisServer', 'this server')
  if (card.kind === 'file_send') {
    return t('settings.pairedServerAccess.fileTitle', 'Allow sending files to {{server}}?', {
      server
    })
  }
  return card.kind === 'server_access'
    ? t('bots.needs.pairedServerAccess', 'Let agents on {{server}} message bots here?', {
        server
      })
    : t('bots.needs.pairedAsk', '{{from}} wants to message {{name}}', {
        from: card.from.sender?.bot?.name ?? card.from.sender?.name ?? card.from.label,
        name: bot.name
      })
}

export function PairedAskNeedRow({
  bot,
  card
}: {
  bot: Bot
  card: PairedServerAskCard
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <NeedRow
      kind="approval"
      title={pairedAskTitle(t, bot, card)}
      host={card.serverName ? <WorktreeHostContextBadge label={card.serverName} /> : null}
      detail={t('bots.row.permissionNeeded', 'Permission needed')}
      action={{
        label: t('bots.needs.open', 'Open'),
        onOpen: () => {
          if (!card.kind && card.rootSession && bot.hostId === LOCAL_EXECUTION_HOST_ID) {
            const sender = card.from.sender?.bot?.name ?? card.from.sender?.name ?? card.from.label
            void openOrchestrationDispatch(card.rootSession, sender, {
              kind: 'environment',
              environmentId: card.environmentId
            })
          } else {
            void openBotChat(bot).then((sessionId) => openBotSession(bot, sessionId))
          }
        }
      }}
    />
  )
}

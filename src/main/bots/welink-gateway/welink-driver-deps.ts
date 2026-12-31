import type { generateRoute } from './welink-smart-model'
import type { findAttachment } from './welink-attachment-quote'
import type { Bot } from '../../../shared/bot-types'
import type { BotAutomationSessions } from '../../automations/bot-automation-launch'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { WelinkGatewayConnection } from './welink-gateway-connection'
import type { resolveMentions } from './welink-business'
import type { WelinkConversationStore } from './welink-conversation-map'
import type { BotTurnWatch } from '../bot-run-turn-watch'

export type WelinkBotDriverDeps = {
  generateRoute?: typeof generateRoute
  findAttachment?: typeof findAttachment
  mentionHome?: string
  resolveNames?: typeof resolveMentions
  download?: (args: string[]) => Promise<void>
  quoteReplies?: boolean
  getBot: () => Bot | undefined
  connection: Pick<WelinkGatewayConnection, 'send' | 'currentStatus'>
  conversations: WelinkConversationStore
  sessions: Pick<BotAutomationSessions, 'startConversation' | 'sendToSession'>
  watchTurns: (waitForShared?: boolean) => Promise<BotTurnWatch>
  sessionHost: () => StructuredAgentSessionHost | null
  stopTurn: (sessionId: string) => Promise<boolean>
  turnRunning: (sessionId: string) => boolean
}

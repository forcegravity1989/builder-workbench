import type { ChatTurn } from './welink-chat-routing'
import type { WelinkConversationEntry } from './welink-conversation-map'
import { startSpan } from '../../observability/tracer'

// Process-local sequence only. Never attach upstream IDs, message text or exception details.
let sequence = 0
export function nextGatewayEventId(): number {
  return ++sequence
}

export function gatewayEvent(
  stage: string,
  attributes: Record<string, boolean | number | string | undefined>
) {
  startSpan('workbench.welink.gateway', { attributes: { stage, ...attributes } }).end()
}

export function logChat(
  request: number,
  hasTool: boolean,
  hasText: boolean,
  hasWelinkSession: boolean
) {
  gatewayEvent('chat', { request, hasTool, hasText, hasWelinkSession })
}

export function logRoute(turn: ChatTurn, entry: WelinkConversationEntry | null, rejected: boolean) {
  gatewayEvent('route', {
    request: turn.request,
    side: !!turn.side,
    rejected,
    bound: !!entry && entry.chatReceived !== false,
    groupMatches: entry?.groupId === turn.groupId,
    sessionMatches: entry?.welinkSessionId === turn.welinkSessionId,
    accountMatches:
      turn.groupId === null
        ? !!entry?.privateAccount && entry.privateAccount === turn.sender.trim()
        : undefined
  })
}

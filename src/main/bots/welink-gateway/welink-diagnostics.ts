import type { ChatTurn } from './welink-chat-routing'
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

export function logRoute(
  turn: ChatTurn,
  entry:
    | { groupId: string | null; welinkSessionId: string; chatReceived?: boolean }
    | null
    | undefined,
  session: string,
  side: boolean,
  rejected: boolean
) {
  gatewayEvent('route', {
    request: turn.request,
    side,
    rejected,
    bound: !!entry?.chatReceived,
    groupMatches: entry?.groupId === turn.groupId,
    sessionMatches: entry?.welinkSessionId === session
  })
}

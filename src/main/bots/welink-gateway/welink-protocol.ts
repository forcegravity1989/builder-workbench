// The WeLink AI-gateway wire protocol: AK/SK subprotocol auth, register/heartbeat frames, and the
// tool_event sequence that posts one aggregated assistant reply into a WeLink conversation.
// Ported from the welink-claude-bridge protocol layer (innersource/AI-Coding_G/bridge); frames the
// BW gateway does not send yet (permission/question cards, thinking parts) stay
// out until their increments need them.
import { createHmac, randomUUID } from 'node:crypto'

export const WELINK_GATEWAY_URL = 'ws://api.inner.welink.huawei.com/appstore-gateway/ws/agent'

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

function beijingISO(date: Date = new Date()): string {
  return new Date(date.getTime() + BEIJING_OFFSET_MS).toISOString().replace(/Z$/, '+08:00')
}

/** `auth.<base64url({ak, ts, nonce, sign})>`, sign = HMAC-SHA256(SK, `${AK}${ts}${nonce}`). */
export function buildAuthSubprotocol(ak: string, sk: string): string | null {
  if (!ak || !sk) {
    return null
  }
  const ts = Math.floor(Date.now() / 1000).toString()
  const nonce = randomUUID()
  const sign = createHmac('sha256', sk).update(`${ak}${ts}${nonce}`).digest('base64')
  const base64 = Buffer.from(JSON.stringify({ ak, ts, nonce, sign }), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
  return `auth.${base64}`
}

export function buildRegisterMessage(input: {
  deviceName: string
  toolType: string
  toolVersion: string
}): unknown {
  return {
    type: 'register',
    deviceName: input.deviceName,
    os: process.platform,
    toolType: input.toolType,
    toolVersion: input.toolVersion,
    macAddress: ''
  }
}

export function buildSessionCreatedMessage(
  welinkSessionId: string,
  toolSessionId: string
): unknown {
  return {
    type: 'session_created',
    welinkSessionId,
    toolSessionId,
    session: { sessionId: toolSessionId }
  }
}

export function buildHeartbeat(): unknown {
  return { type: 'heartbeat', timestamp: beijingISO() }
}

export type WelinkToolEvent = {
  type: 'tool_event'
  toolSessionId: string
  event: { protocol?: 'cloud'; type: string; properties: Record<string, unknown> }
}

function toolEvent(
  toolSessionId: string,
  eventType: string,
  properties: Record<string, unknown>
): WelinkToolEvent {
  return { type: 'tool_event', toolSessionId, event: { type: eventType, properties } }
}

function frameId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}

/** An assistant message with its full text in one part: the frames WeLink renders as one reply. */
export function buildReplyFrames(
  toolSessionId: string,
  text: string,
  business?: {
    atList?: string[]
    quoteMessageId?: string
    messageType?: 'FILE_MSG' | 'PICTURE_MSG' | 'VIDEO_MSG' | 'IMAGESPAN_MSG'
  },
  replyTrace?: string
): (
  | WelinkToolEvent
  | { type: 'tool_done'; toolSessionId: string; traceId: string; businessPushType: string }
)[] {
  const messageId = frameId('msg')
  const partId = frameId('prt')
  // Bridge SDK projects message boundaries into cloud step events and ends the run with tool_done.
  if (business?.atList?.length || business?.messageType || business?.quoteMessageId) {
    const envelope = {
      toolSessionId,
      traceId: replyTrace || randomUUID(),
      businessPushType: replyTrace ? 'q_a' : 'active_push'
    }
    const cloud = (type: string, properties: Record<string, unknown>): WelinkToolEvent => ({
      ...envelope,
      type: 'tool_event',
      event: { protocol: 'cloud', type, properties }
    })
    return [
      cloud('step.start', { messageId }),
      cloud('text.done', {
        messageId,
        partId,
        content: text,
        extParameters: { businessExtParam: business }
      }),
      cloud('step.done', { messageId }),
      { ...envelope, type: 'tool_done' }
    ]
  }
  const stepTokens = { total: Math.ceil(text.length * 1.5), input: 0, output: 0 }
  return [
    toolEvent(toolSessionId, 'message.updated', {
      info: {
        id: messageId,
        sessionID: toolSessionId,
        role: 'assistant',
        time: { created: Date.now() }
      }
    }),
    toolEvent(toolSessionId, 'message.part.updated', {
      part: { id: partId, sessionID: toolSessionId, messageID: messageId, type: 'step-start' }
    }),
    toolEvent(toolSessionId, 'message.part.updated', {
      part: { id: partId, sessionID: toolSessionId, messageID: messageId, type: 'text', text: '' }
    }),
    toolEvent(toolSessionId, 'session.status', {
      sessionID: toolSessionId,
      status: { type: 'busy' }
    }),
    {
      type: 'tool_event',
      toolSessionId,
      event: {
        type: 'message.part.delta',
        properties: {
          sessionID: toolSessionId,
          messageID: messageId,
          partID: partId,
          field: 'text',
          delta: text
        }
      }
    },
    toolEvent(toolSessionId, 'message.part.updated', {
      part: { id: partId, sessionID: toolSessionId, messageID: messageId, type: 'text', text }
    }),
    toolEvent(toolSessionId, 'message.part.updated', {
      part: {
        id: partId,
        sessionID: toolSessionId,
        messageID: messageId,
        type: 'step-finish',
        tokens: {
          total: stepTokens.total,
          input: 0,
          output: stepTokens.total,
          reasoning: 0,
          cache: { write: 0, read: 0 }
        },
        cost: 0,
        reason: 'stop'
      }
    }),
    toolEvent(toolSessionId, 'session.status', {
      sessionID: toolSessionId,
      status: { type: 'idle' }
    }),
    toolEvent(toolSessionId, 'session.idle', { sessionID: toolSessionId })
  ]
}

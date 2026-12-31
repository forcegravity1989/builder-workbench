import type { Route } from './welink-topics'
import type { context, Mentions } from './welink-business'
import { groupAddress, type WelinkConversationEntry } from './welink-conversation-map'
import type { WelinkGroupMode } from './welink-group-mode'

/** In parallel mode, names the sender so the bot's Chats panel tells the group's conversations apart. */
export function conversationTitle(groupId: string | null, sender: string): string {
  const place = groupId ? `WeLink 群 ${groupAddress(groupId).id?.slice(-8)}` : 'WeLink 私聊'
  return sender ? `${place} · ${sender}` : place
}

export function messageBody(
  { groupId, sender, business }: ChatTurn,
  body: string,
  prefix = business.prefix
): string {
  // The group context the skills read (groupId for history/push, sender for attribution):
  // startConversation has no per-message system prompt, so the source rides on the text.
  const address = groupAddress(groupId)
  const sourceLine = groupId
    ? `[WeLink 群 groupId=${address.id}${address.assistant ? ` assistantAccount=${address.assistant}` : ''}${sender ? ` sender=${sender}` : ''}]`
    : `[WeLink 私聊${sender ? ` sender=${sender}` : ''}]`

  const origin =
    groupId && sender.startsWith('dig_') ? '来自助手，本轮不要转派或再次提及助手。\n' : ''
  return `${sourceLine}\n${origin}${prefix}${body}`
}
/** One sender's questions within one conversation, so two of theirs cannot each open a session.
 *  Commands ride their own lane: a question waiting for a free slot must not hold up the very cancel
 *  that would free one. Serial mode keeps the whole conversation in one lane, commands included. */
export function laneKey(
  input: Pick<ChatTurn, 'toolSessionId' | 'sender'>,
  mode: WelinkGroupMode,
  command: boolean
): string {
  return JSON.stringify(
    mode.parallel
      ? [input.toolSessionId, mode.epoch, input.sender, command ? 'command' : 'chat']
      : [input.toolSessionId, mode.epoch]
  )
}

export type ChatInput = {
  request?: number
  traceId?: string
  business: ReturnType<typeof context>
  toolSessionId: string
  welinkSessionId?: string
  groupId: string | null
  sender: string
  text: string
}

/** A message and the mode it starts in: routing, session titles
 *  and reply naming then agree for the whole turn, even if the owner switches while it runs. */
export type QueuedChat = ChatInput & {
  mode: WelinkGroupMode
  side: { question: string } | null
}

export type ChatTurn = QueuedChat & {
  welinkSessionId: string
  route?: Route
  names?: Promise<Mentions | undefined>
}

// Resolve after dequeue. Only a pending create_session has no chat owner yet.
export function resolveChatRoute(input: QueuedChat, entry: WelinkConversationEntry | null) {
  const welinkSessionId = input.welinkSessionId ?? entry?.welinkSessionId ?? input.toolSessionId
  const turn: ChatTurn = { ...input, welinkSessionId }
  const rejected =
    (!!turn.side || !!turn.mode.smart) &&
    !!entry &&
    (entry.chatReceived === false
      ? entry.welinkSessionId !== welinkSessionId
      : !matchesSideTarget(turn, entry))
  return { turn, rejected }
}

/** A null group identifies a direct chat, not which account owns it. */
export function matchesSideTarget(turn: ChatTurn, entry: WelinkConversationEntry | null): boolean {
  return (
    entry?.toolSessionId === turn.toolSessionId &&
    entry.welinkSessionId === turn.welinkSessionId &&
    entry.groupId === turn.groupId &&
    (turn.groupId !== null ||
      (!!entry.privateAccount && entry.privateAccount === turn.sender.trim()))
  )
}

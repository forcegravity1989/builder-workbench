import { gatewayEvent } from './welink-diagnostics'
import type { ChatTurn, WelinkBotDriverDeps } from './welink-bot-driver'
import { accounts, outbound, resolveMentions, replyMessage, type Mentions } from './welink-business'
import { rememberedMentions } from './welink-mention-memory'
import { findAttachment } from './welink-attachment-quote'
import { groupAddress } from './welink-conversation-map'
import { buildReplyFrames } from './welink-protocol'

export class WelinkDelivery {
  private readonly pendingMedia = new Map<string, number>()

  constructor(
    private readonly deps: WelinkBotDriverDeps,
    private readonly signal: AbortSignal
  ) {}
  names(groupId: string, ids: string[]) {
    return rememberedMentions(
      this.deps.mentionHome,
      groupAddress(groupId).id ?? groupId,
      ids,
      this.deps.resolveNames ?? resolveMentions,
      this.signal
    )
  }
  async push(
    groupId: string | null,
    text: string,
    atList?: string[],
    owner?: string
  ): Promise<string | null> {
    const bot = this.deps.getBot()
    if (!bot || bot.paused || this.signal.aborted) {
      return 'ASSISTANT_UNAVAILABLE'
    }
    if (this.deps.connection.currentStatus.state !== 'open') {
      return 'ASSISTANT_NOT_CONNECTED'
    }
    const target = this.deps.conversations.resolvePushTarget(groupId)
    if (typeof target === 'string') {
      return target
    }
    if (
      owner !== undefined &&
      (!owner || target.groupId !== null || target.privateAccount !== owner)
    ) {
      return 'SESSION_NOT_FOUND'
    }
    const mentions = accounts(atList)
    if (
      atList &&
      (!groupId || !mentions || mentions.includes(groupAddress(target.groupId).assistant ?? ''))
    ) {
      return 'INVALID_MENTIONS'
    }
    const names = mentions && groupId ? await this.names(groupId, mentions) : undefined
    const current = this.deps.conversations.resolvePushTarget(groupId)
    if (typeof current === 'string') {
      return current
    }
    if (
      (owner !== undefined && current.privateAccount !== owner) ||
      current.toolSessionId !== target.toolSessionId ||
      current.groupId !== target.groupId
    ) {
      return 'SESSION_NOT_FOUND'
    }
    const active = this.deps.getBot()
    if (!active || active.paused || this.signal.aborted) {
      return 'ASSISTANT_UNAVAILABLE'
    }
    if (this.deps.connection.currentStatus.state !== 'open') {
      return 'ASSISTANT_NOT_CONNECTED'
    }
    const message = outbound(text, names)
    if (!message) {
      return 'INVALID_MEDIA'
    }
    return this.deliver(target.toolSessionId, target.groupId, message)
  }

  postReply(turn: ChatTurn, text: string, names?: Mentions) {
    const message = replyMessage(
      text,
      groupAddress(turn.groupId).assistant || !text.includes('/:um_begin{') ? names : undefined
    )
    return this.deliver(
      turn.toolSessionId,
      turn.groupId,
      message,
      turn.traceId,
      this.deps.quoteReplies ? turn.business.messageId : undefined
    ).then((result) => {
      gatewayEvent('reply', { request: turn.request, result: result ?? 'submitted' })
      return result
    })
  }

  private async deliver(
    tool: string,
    group: string | null,
    message: ReturnType<typeof replyMessage>,
    trace?: string,
    quoteMessageId?: string
  ) {
    const { body, business, followUp } = message
    if (followUp && (!group || !groupAddress(group).assistant)) {
      return 'SESSION_NOT_FOUND'
    }
    // Identical uploads have no client nonce in history. Keep the marker reserved
    // during lookup and briefly after an upload with no confirmed server ID.
    const key =
      group && groupAddress(group).assistant && business.messageType
        ? JSON.stringify([group, body])
        : undefined
    if (key && (followUp ? this.pendingMedia.has(key) : this.pendingMedia.get(key) === Infinity)) {
      return 'MEDIA_PENDING'
    }
    if (key) {
      this.pendingMedia.set(key, Infinity)
    }
    let confirmed = false
    try {
      const since = Date.now()
      if (!this.sendText(tool, body, { ...business, quoteMessageId }, trace)) {
        return 'SEND_FAILED'
      }
      if (!followUp || !group) {
        return null
      }
      const id = await (this.deps.findAttachment ?? findAttachment)(
        group,
        body,
        since,
        this.signal
      ).catch(() => undefined)
      confirmed = !!id
      const bot = this.deps.getBot()
      if (
        !id ||
        !bot ||
        bot.paused ||
        this.signal.aborted ||
        this.deps.connection.currentStatus.state !== 'open' ||
        this.deps.conversations.get(tool)?.groupId !== group ||
        !this.sendText(tool, followUp.body, { atList: followUp.atList, quoteMessageId: id })
      ) {
        return 'MEDIA_SUBMITTED_MENTION_UNCONFIRMED'
      }
      return null
    } finally {
      if (key) {
        if (confirmed) {
          this.pendingMedia.delete(key)
        } else {
          const until = Date.now() + 5000
          this.pendingMedia.set(key, until)
          setTimeout(() => {
            if (this.pendingMedia.get(key) === until) {
              this.pendingMedia.delete(key)
            }
          }, 5000).unref()
        }
      }
    }
  }

  private sendText(
    toolSessionId: string,
    text: string,
    business: Parameters<typeof buildReplyFrames>[2],
    replyTrace?: string
  ): boolean {
    return (
      !this.signal.aborted &&
      buildReplyFrames(toolSessionId, text, business, replyTrace).every((frame) =>
        this.deps.connection.send(frame)
      )
    )
  }
}

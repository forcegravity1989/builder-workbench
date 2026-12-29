import { isTeamBot } from '../../../../../bots/team-bot-visibility'
import {
  requireUploadSession,
  requireStoredFiles
} from '../../../../orchestration/federation/paired-server-asks/peer-file-transfer'
// `send --to bot:<name> --item <n> --file`: files sent with mail about an item, admitted as its comments'
// are into the chat the mail goes to (the item's, or Home). Images go with the mail as the chat's image
// blocks; other files join the body as `@path`. A paired Orca's files arrive already uploaded to this store.
import { isAgentInlineImagePath } from '../../../../../../shared/native-chat/input/composer/agent-inline-image-types'
import { formatNativeChatFileReference } from '../../../../../../shared/native-chat/input/composer/agent-image-paste'
import { parseBotAddress, botOfAddress } from '../../../../../../shared/bot-roster'
import { admitBotItemCommentAttachments } from '../../../../../bots/bot-item-comment-attachments'
import { BotItemError } from '../../../../../bots/bot-item-error'
import { botHomeMailSession } from '../../../../../bots/bot-mail-chat'
import {
  getAgentSessionAttachmentClaimer,
  getAgentSessionAttachmentStore
} from '../../../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { botChatTakingMail } from '../../bots-chats'

type ItemMail = {
  teamOnly?: () => boolean
  to: string
  params: { item?: string; body?: string; files?: string[] }
  localStoreCopy?: boolean
  attachments?: readonly string[]
  images?: readonly string[]
}

/** `chat` is the item's chat `routeBotMail` chose, or undefined for Home; the files are claimed for
 *  that same chat, so they never land in one chat while the mail goes to another. */
export async function withItemMailFiles<T extends ItemMail>(
  runtime: OrcaRuntimeService,
  mail: T,
  chat: string | undefined
): Promise<T> {
  const local = mail.params.files ?? []
  const uploaded = mail.attachments ?? []
  if (local.length === 0 && uploaded.length === 0) {
    return mail
  }
  const name = parseBotAddress(mail.to)
  const bot = name === null ? undefined : botOfAddress(runtime.bots.list(), name)
  if (!bot || (local.length && mail.params.item === undefined)) {
    throw new OrchestrationError(
      'invalid_argument',
      "--file goes with --to bot:<name> --item <n>: the files go to that item's chat, or the Home Chat once that chat is closed. Nothing was sent."
    )
  }
  const checkTarget = () => {
    if (
      mail.teamOnly?.() &&
      !runtime.bots.list().some((current) => current.id === bot.id && isTeamBot(current))
    ) {
      throw new OrchestrationError('invalid_argument', '文件接收授权已失效。')
    }
  }
  checkTarget()
  await runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
  if (uploaded.length) {
    requireStoredFiles(uploaded)
  }
  const others = uploaded.filter((path) => !isAgentInlineImagePath(path))
  const body = [mail.params.body?.trimEnd(), others.map(formatNativeChatFileReference).join('\n')]
    .filter(Boolean)
    .join('\n\n')
  try {
    const { text, images } = await admitBotItemCommentAttachments(
      {
        store: getAgentSessionAttachmentStore(),
        local: local.length > 0,
        claim: getAgentSessionAttachmentClaimer(),
        // The item's chat closing after it was chosen refuses the mail, which can no longer reach it.
        chat: async () => {
          const target =
            chat === undefined
              ? { sessionId: await botHomeMailSession(runtime, bot), title: null }
              : await botChatTakingMail(runtime, bot, chat)
          if (target && uploaded.length && !mail.localStoreCopy) {
            await requireUploadSession(uploaded, target.sessionId)
          }
          checkTarget()
          return target
        }
      },
      body,
      uploaded.filter(isAgentInlineImagePath),
      local
    )
    return {
      ...mail,
      params: { ...mail.params, body: text },
      images: images.map(({ path }) => path)
    }
  } catch (error) {
    if (error instanceof BotItemError) {
      throw new OrchestrationError('invalid_argument', `${error.message} Nothing was sent.`)
    }
    throw error
  }
}

/** The mail's body with its images named as `@path` too, for mail that carries no image blocks. */
export function itemMailFilesBody(mail: Pick<ItemMail, 'params' | 'images'>): string {
  const images = (mail.images ?? []).map(formatNativeChatFileReference).join('\n')
  return [mail.params.body?.trimEnd(), images].filter(Boolean).join('\n\n')
}

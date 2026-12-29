import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import {
  AGENT_SESSION_ATTACHMENT_MAX_BYTES,
  sanitizeAgentSessionAttachmentName,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES
} from '../../../../../shared/agent-session/agent-session-attachments'
import { BOT_ITEM_COMMENT_FILE_MAX_COUNT } from '../../../../../shared/bots/bot-items'
import { isAgentInlineImagePath } from '../../../../../shared/native-chat/input/composer/agent-inline-image-types'
import { OrchestrationError } from '../../orchestration-error'
const MB = 1024 * 1024
function refused(message: string): OrchestrationError {
  return new OrchestrationError('invalid_argument', `${message} Nothing was sent.`, {
    effectsApplied: false
  })
}

export async function checkMailFiles(files: string[]): Promise<void> {
  // The limits a local `send --item --file` has, checked before anything is uploaded.
  // The paired Orca classifies by the name it stores, so classify by that name too.
  const isImage = files.map((path) =>
    isAgentInlineImagePath(sanitizeAgentSessionAttachmentName(basename(path)))
  )
  const imageCount = isImage.filter(Boolean).length
  if (imageCount > AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT) {
    throw refused(`A message takes up to ${AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT} images.`)
  }
  if (files.length - imageCount > BOT_ITEM_COMMENT_FILE_MAX_COUNT) {
    throw refused(`A message takes up to ${BOT_ITEM_COMMENT_FILE_MAX_COUNT} files besides images.`)
  }
  const sizes = await Promise.all(
    files.map(async (path) => {
      const info = await stat(path).catch(() => null)
      if (!info?.isFile()) {
        throw refused(`${basename(path)} can't be read.`)
      }
      if (info.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
        throw refused(`${basename(path)} is over ${AGENT_SESSION_ATTACHMENT_MAX_BYTES / MB} MB.`)
      }
      return info.size
    })
  )
  const imageBytes = sizes.reduce((sum, size, index) => (isImage[index] ? sum + size : sum), 0)
  if (imageBytes > AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES) {
    throw refused(
      `These images add up to ${Math.ceil(imageBytes / MB)} MB. A message takes up to ${AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES / MB} MB.`
    )
  }
}

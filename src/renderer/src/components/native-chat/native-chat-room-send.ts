import { trackUsageAction } from '@/workbench/track-usage-action'
import { useCallback, useContext } from 'react'
import { NativeChatBotChatRoomContext } from './native-chat-room-context'
import type { NativeChatStructuredComposerSend } from './composer/submit/use-native-chat-structured-composer-send'

/** Reports accepted text submissions, excluding slash commands. */
export function useNativeChatMonicaSendTracking(
  send: NativeChatStructuredComposerSend
): NativeChatStructuredComposerSend {
  const room = useContext(NativeChatBotChatRoomContext)
  const isBotHome = room?.isBotHome
  return useCallback<NativeChatStructuredComposerSend>(
    async (text, ...rest) => {
      const accepted = await send(text, ...rest)
      if (accepted) {
        if (!text.trimStart().startsWith('/')) {
          trackUsageAction(isBotHome ? 'bot.dispatch' : 'session.continue')
        }
      }
      return accepted
    },
    [send, isBotHome]
  )
}

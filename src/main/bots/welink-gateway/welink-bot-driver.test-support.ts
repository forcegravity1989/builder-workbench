import type { Bot } from '../../../shared/bot-types'
import type { WelinkBotDriverDeps } from './welink-bot-driver'
import { WelinkConversationStore } from './welink-conversation-map'
import type { WelinkInvoke } from './welink-gateway-connection'

export function chatInvoke(text: string, imGroupId?: string): WelinkInvoke {
  return {
    action: 'chat',
    welinkSessionId: 'wl-1',
    payload: {
      toolSessionId: 'tool-1',
      text,
      sendUserAccount: 'user-1',
      ...(imGroupId ? { imGroupId } : {})
    }
  }
}

export const SEND = { sessionId: 'orca-1', clientMessageId: 'm-1', fingerprint: 'f-1' }

export function createDriverDeps(
  folder: string,
  sent: unknown[],
  sessionTexts: string[]
): WelinkBotDriverDeps {
  return {
    mentionHome: folder,
    resolveNames: async (ids: string[]) =>
      new Map(ids.map((id) => [id, id.startsWith('dig_') ? '助手' : '小张'])),
    getBot: (): Bot => ({
      id: 'bot-1',
      name: '测试助手',
      hostId: 'local',
      folder,
      folderWorkspaceId: 'fw-1',
      agent: 'claude',
      avatar: null,
      paused: false,
      permissionMode: 'ask',
      notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
      members: [],
      slack: null,
      chatSessionId: null,
      linear: null,
      github: null,
      createdAt: 1,
      updatedAt: 1
    }),
    connection: {
      send: (frame) => {
        sent.push(frame)
        return true
      },
      currentStatus: { state: 'open' }
    },
    conversations: new WelinkConversationStore('bot-1', folder),
    sessions: {
      startConversation: async (_bot: unknown, options: { text: string }) => {
        sessionTexts.push(options.text)
        return SEND
      },
      sendToSession: async (_bot: unknown, _id: string, text: string) => {
        sessionTexts.push(text)
        return SEND
      }
    },
    watchTurns: async () => ({
      next: () => new Promise<never>(() => {}),
      dispose: () => {}
    }),
    sessionHost: () => null,
    stopTurn: async () => false,
    turnRunning: () => false
  }
}

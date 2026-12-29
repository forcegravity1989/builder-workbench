import { botHomeFolder } from '../bot-home'
import { hostname } from 'node:os'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botTurns, runtimeBotAutomationSessions } from '../bot-automation-sessions'
import { requireStructuredHost } from '../bot-chat-session'
import { watchBotTurnEnds } from '../bot-run-turn-watch'
import { stopChat } from '../../external-conversations/external-conversation-chat'
import { WelinkBotDriver } from './welink-bot-driver'
import { WelinkConversationStore } from './welink-conversation-map'
import { readWelinkCredentials } from './welink-credentials'
import { WelinkGatewayConnection, type WelinkGatewayStatus } from './welink-gateway-connection'
import { createWelinkPushServer } from './welink-push-server'

type GatewayInstance = {
  connection: WelinkGatewayConnection
  driver: WelinkBotDriver
}

export type WelinkGatewayService = {
  currentOwner?: () => Promise<string | null>
  notifyOwner?(botId: string, owner: string, text: string): Promise<void>
  start(): Promise<void>
  stop(): void
  /** After credentials were saved (or cleared) for one bot: reconnect it on the new pair. */
  refreshBot(botId: string): Promise<void>
  stopBot(botId: string): void
  statusFor(botId: string): WelinkGatewayStatus
  statuses(): Record<string, WelinkGatewayStatus>
}

export function createWelinkGatewayService(
  runtime: OrcaRuntimeService,
  toolVersion: string,
  currentOwner?: () => Promise<string | null>
): WelinkGatewayService {
  const instances = new Map<string, GatewayInstance>()

  const server = createWelinkPushServer(
    (assistant, groupId, text, atList) => {
      const matches = runtime.bots.list().filter((bot) => bot.name === assistant)
      if (matches.length > 1) {
        return 'ASSISTANT_AMBIGUOUS'
      }
      if (!matches.length) {
        return 'ASSISTANT_NOT_FOUND'
      }
      const instance = instances.get(matches[0].id)
      return instance ? instance.driver.push(groupId, text, atList) : 'ASSISTANT_NOT_CONNECTED'
    },
    async (assistant, groupId, groupName) => {
      const matches = runtime.bots.list().filter((bot) => bot.name === assistant)
      const bot = matches[0]
      const denied = { ok: false, reason: 'GROUP_NOT_BOUND' } as const
      if (!runtime.bots.enabled() || matches.length !== 1 || !instances.has(bot.id)) {
        return denied
      }
      const bound = () => {
        const target = new WelinkConversationStore(bot.id).resolvePushTarget(groupId)
        return typeof target !== 'string' && target.chatReceived === true
      }
      if (!bound()) {
        return denied
      }
      const { lookupGroupSpace } = await import('../../ipc/team-collaboration')
      const result = await lookupGroupSpace(groupId, groupName)
      return instances.has(bot.id) && bound() ? result : denied
    }
  )
  server.on('error', (error) => console.warn('[welink-gateway] local push unavailable', error))

  const stopBot = (botId: string): void => {
    const instance = instances.get(botId)
    if (instance) {
      instance.driver.dispose()
      instance.connection.disconnect()
      instances.delete(botId)
      if (!instances.size) {
        server.close()
        server.closeAllConnections()
      }
    }
  }

  const connectBot = async (bot: { id: string; name: string; folder: string }): Promise<void> => {
    const credentials = readWelinkCredentials(bot.id)
    stopBot(bot.id)
    if (!credentials) {
      return
    }
    const connection = new WelinkGatewayConnection({
      ak: credentials.ak,
      sk: credentials.sk,
      deviceName: `${hostname()}-${bot.name}`,
      toolType: 'workbench-project-bot',
      toolVersion,
      onInvoke: (invoke) => {
        void instances
          .get(bot.id)
          ?.driver.handleInvoke(invoke)
          .catch((error: unknown) =>
            console.warn(`[welink-gateway] invoke failed for ${bot.name}:`, error)
          )
      }
    })
    const driver = new WelinkBotDriver({
      mentionHome: botHomeFolder(bot),
      getBot: () =>
        runtime.bots.enabled()
          ? runtime.bots.list().find((entry) => entry.id === bot.id)
          : undefined,
      connection,
      conversations: new WelinkConversationStore(bot.id),
      sessions: runtimeBotAutomationSessions(runtime),
      watchTurns: async (waitForShared) =>
        watchBotTurnEnds(await requireStructuredHost(runtime), { ownTurnOnly: !waitForShared }),
      sessionHost: getStructuredAgentSessionHost,
      stopTurn: async (sessionId) =>
        (await stopChat(getStructuredAgentSessionHost(), { sessionId })).outcome === 'accepted',
      turnRunning: botTurns.running
    })
    instances.set(bot.id, { connection, driver })
    if (instances.size === 1) {
      server.listen(3000, '127.0.0.1')
    }
    await connection.connect().catch((error: unknown) => {
      // The connection keeps its own closed status with the reason; a failed first attempt still
      // schedules reconnects from the close handler.
      console.warn(`[welink-gateway] connect failed for ${bot.name}:`, error)
    })
  }

  return {
    async start() {
      await Promise.all(
        runtime.bots
          .list()
          .filter(({ id }) => !instances.has(id))
          .map(connectBot)
      )
    },
    stop() {
      for (const botId of instances.keys()) {
        stopBot(botId)
      }
    },
    async refreshBot(botId) {
      const bot = runtime.bots.list().find((entry) => entry.id === botId)
      if (!bot) {
        stopBot(botId)
        return
      }
      await connectBot(bot)
    },
    stopBot,
    currentOwner,
    async notifyOwner(botId, owner, text) {
      await instances.get(botId)?.driver.push(null, text, undefined, owner)
    },
    statusFor(botId) {
      return instances.get(botId)?.connection.currentStatus ?? { state: 'unconfigured' }
    },
    statuses() {
      const statuses: Record<string, WelinkGatewayStatus> = {}
      for (const bot of runtime.bots.list()) {
        statuses[bot.id] = instances.get(bot.id)?.connection.currentStatus ?? {
          state: 'unconfigured'
        }
      }
      return statuses
    }
  }
}

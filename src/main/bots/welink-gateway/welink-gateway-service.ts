// The host's WeLink gateways: at Workbench start, every project bot with assistant credentials gets
// one connection that lives until the app quits (an in-process module, like the automation
// scheduler — bots' resident logic is main-process, only agents spawn). Statuses are the sockets'
// own; nothing here can claim a connection that isn't.
import { app } from 'electron'
import { rmSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { PROJECT_BOT_TEMPLATE_ID } from '../../../shared/bots/bot-templates'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botTurns, runtimeBotAutomationSessions } from '../bot-automation-sessions'
import { requireStructuredHost } from '../bot-chat-session'
import { watchBotTurnEnds } from '../bot-run-turn-watch'
import { stopChat } from '../../external-conversations/external-conversation-chat'
import { WelinkBotDriver } from './welink-bot-driver'
import { WelinkConversationStore } from './welink-conversation-map'
import { readWelinkCredentials, type WelinkAssistantCredentials } from './welink-credentials'
import { WelinkGatewayConnection, type WelinkGatewayStatus } from './welink-gateway-connection'
import { welinkGatewayFolder } from './welink-gateway-paths'

type GatewayInstance = {
  connection: WelinkGatewayConnection
  driver: WelinkBotDriver
}

type ConfiguredBot = { id: string; name: string; credentials: WelinkAssistantCredentials }

export type WelinkGatewayService = {
  start(): Promise<void>
  stop(): void
  /** After credentials were saved (or cleared) for one bot: reconnect it on the new pair. */
  refreshBot(botId: string): Promise<void>
  stopBot(botId: string): void
  statusFor(botId: string): WelinkGatewayStatus
  statuses(): Record<string, WelinkGatewayStatus>
}

/** Everything a deleted bot leaves here: its sealed pair and its conversation map. */
export function forgetWelinkGatewayState(botId: string): void {
  const folder = welinkGatewayFolder()
  rmSync(join(folder, `${botId}.welink-credentials.json`), { force: true })
  rmSync(join(folder, `${botId}.conversations.json`), { force: true })
}

export function createWelinkGatewayService(runtime: OrcaRuntimeService): WelinkGatewayService {
  const instances = new Map<string, GatewayInstance>()

  const configuredBots = (): ConfiguredBot[] => {
    const found: ConfiguredBot[] = []
    for (const bot of runtime.bots.list()) {
      if (bot.templateId !== PROJECT_BOT_TEMPLATE_ID) {
        continue
      }
      const credentials = readWelinkCredentials(bot.id)
      if (credentials) {
        found.push({ id: bot.id, name: bot.name, credentials })
      }
    }
    return found
  }

  const stopBot = (botId: string): void => {
    const instance = instances.get(botId)
    if (instance) {
      instance.driver.dispose()
      instance.connection.disconnect()
      instances.delete(botId)
    }
  }

  const connectBot = async (configured: ConfiguredBot): Promise<void> => {
    const bot = runtime.bots.list().find((entry) => entry.id === configured.id)
    if (!bot) {
      return
    }
    stopBot(configured.id)
    const connection = new WelinkGatewayConnection({
      ak: configured.credentials.ak,
      sk: configured.credentials.sk,
      deviceName: `${hostname()}-${configured.name}`,
      toolType: 'workbench-project-bot',
      toolVersion: app.getVersion(),
      onInvoke: (invoke) => {
        void instances
          .get(configured.id)
          ?.driver.handleInvoke(invoke)
          .catch((error: unknown) =>
            console.warn(`[welink-gateway] invoke failed for ${configured.name}:`, error)
          )
      }
    })
    const driver = new WelinkBotDriver({
      getBot: () => runtime.bots.list().find((entry) => entry.id === configured.id),
      connection,
      conversations: new WelinkConversationStore(configured.id),
      sessions: runtimeBotAutomationSessions(runtime),
      watchTurns: async () =>
        watchBotTurnEnds(await requireStructuredHost(runtime), { ownTurnOnly: true }),
      sessionHost: getStructuredAgentSessionHost,
      stopTurn: async (sessionId) =>
        (await stopChat(getStructuredAgentSessionHost(), { sessionId })).outcome === 'accepted',
      turnRunning: botTurns.running
    })
    instances.set(configured.id, { connection, driver })
    await connection.connect().catch((error: unknown) => {
      // The connection keeps its own closed status with the reason; a failed first attempt still
      // schedules reconnects from the close handler.
      console.warn(`[welink-gateway] connect failed for ${configured.name}:`, error)
    })
  }

  let quitHooked = false

  return {
    async start() {
      if (!quitHooked) {
        quitHooked = true
        app.on('will-quit', () => {
          for (const botId of instances.keys()) {
            stopBot(botId)
          }
        })
      }
      await Promise.all(
        configuredBots()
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
      const configured = configuredBots().find((entry) => entry.id === botId)
      if (!configured) {
        stopBot(botId)
        return
      }
      await connectBot(configured)
    },
    stopBot,
    statusFor(botId) {
      return instances.get(botId)?.connection.currentStatus ?? { state: 'unconfigured' }
    },
    statuses() {
      const statuses: Record<string, WelinkGatewayStatus> = {}
      for (const bot of runtime.bots.list()) {
        if (bot.templateId === PROJECT_BOT_TEMPLATE_ID) {
          statuses[bot.id] = instances.get(bot.id)?.connection.currentStatus ?? {
            state: 'unconfigured'
          }
        }
      }
      return statuses
    }
  }
}

let active: WelinkGatewayService | null = null

/** The one gateway service of this Workbench process; started with the main window's services. */
export function startWelinkGatewayService(runtime: OrcaRuntimeService): WelinkGatewayService {
  if (!active) {
    active = createWelinkGatewayService(runtime)
  }
  void active.start()
  return active
}

export function welinkGatewayService(): WelinkGatewayService | null {
  return active
}

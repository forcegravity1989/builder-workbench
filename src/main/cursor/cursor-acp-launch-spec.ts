import { join } from 'node:path'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { CURSOR_ACP_DIALECT } from '../acp/acp-dialects/cursor-dialect'
import { readCursorModelCatalog } from '../acp/acp-dialects/cursor-model-catalog'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import { CURSOR_MINIMUM_VERSIONS } from '../acp/launch/acp-minimum-versions'
import { deliverCursorInstructions } from '../acp/launch/acp-instructions'
import { agentSessionSetupFor } from '../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import { repairCursorAgentHttp1 } from './cli-config-http1-repair'
import type { StructuredAgentSessionHistory } from '../native-chat/conversation-adoption/structured-agent-cli-conversations'

// `--resume <id>` reads the terminal store; it cannot open a chat's ACP session.
const CURSOR_SESSION_HISTORY: StructuredAgentSessionHistory = {
  rowAgents: ['cursor'],
  rowSessionId: (link) => link.handle.nativeId,
  parseResumeArgs: () => null
}

// The config folder holds Cursor's allowlist and sessions; its login lives elsewhere per platform.
function cursorConfigDirectory(homePath: string, env: NodeJS.ProcessEnv): string {
  const xdg = (env.XDG_CONFIG_HOME ?? process.env.XDG_CONFIG_HOME)?.trim()
  return xdg ? join(xdg, 'cursor') : join(homePath, '.cursor')
}

const cursorAccountBinding = directoryAccountBinding('CURSOR_CONFIG_DIR', cursorConfigDirectory)

export const CURSOR_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'cursor',
  command: 'cursor-agent',
  // No bypass flag; full access approves permission requests individually.
  args: () => ['--disable-auto-update', 'acp'],
  env: {},
  dialect: CURSOR_ACP_DIALECT,
  loginCommand: agentSessionSetupFor('cursor')?.loginCommand ?? [],
  // No authMethod: `authenticate` while signed out opens a browser and waits.
  account: {
    ...cursorAccountBinding,
    // The pinned account dir is only known here, and a terminal launch cannot await a rewrite from
    // its synchronous env builder, so this is the one spawn that repairs its own config dir.
    prepare: async (env) => {
      // A rejected prepare aborts the spawn, so this optional repair must not be able to throw;
      // the repair itself already reports a blocked rewrite.
      await repairCursorAgentHttp1(env).catch((error: unknown) => {
        console.warn('[cursor] HTTP/1 repair failed before spawn:', error)
      })
    }
  },
  // The install script's default prefix.
  installDirectories: ({ homePath }) => [join(homePath, '.local', 'bin')],
  minimumVersions: CURSOR_MINIMUM_VERSIONS,
  modelDiscovery: {
    kind: 'initialize',
    read: (_initialized, connection) => readCursorModelCatalog(connection),
    // Each model's listed defaults are its own, not the model a new session starts on.
    listingNamesConfiguredModel: false
  },
  instructions: deliverCursorInstructions,
  instructionsInWorkspace: true,
  transcriptImport: null,
  sessionHistory: CURSOR_SESSION_HISTORY,
  // No session/close or delete: a naming task's session would stay in the user's Cursor history.
  keepsEverySession: true
}

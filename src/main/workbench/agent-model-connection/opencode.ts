import { basename, isAbsolute, normalize } from 'node:path'
import { resolveOpenCodeConfigDirectory } from '../../../shared/agent-launch/plugins/opencode/opencode-config-directory'
import type { AgentStartupShell } from '../../../shared/agent-launch/startup/tui-agent-startup-shell'
import type { ProviderProtocol } from '../../../shared/workbench/agent-model-connection'
import { probeOpenCodeLaunchCapabilities } from '../../opencode/model-launch/opencode-launch-capabilities'
import type {
  NativeAvailability,
  NativeField,
  NativeSelection,
  NativeTargetInput
} from './native-target'
import { inspectOpenCodeConfig } from './opencode-config'
import { resolveWindowsOpenCodeLaunch } from './opencode-windows'

// Both releases consume the V1 provider shape; the reverse compatibility does not hold.
const verifiedVersions = new Set(['1.18.35', '2.0.24'])
const protocols = ['openai-chat'] as const satisfies readonly ProviderProtocol[]
const alternateXdgRoots = ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME']
const safeOpenCodeEnv = new Set([
  'OPENCODE_PERMISSION',
  'OPENCODE_DISABLE_AUTOUPDATE',
  'OPENCODE_DISABLE_MODELS_FETCH',
  'OPENCODE_DISABLE_LSP_DOWNLOAD',
  'OPENCODE_DISABLE_TERMINAL_TITLE'
])

function isOpenCodeOverride(name: string): boolean {
  return (
    (name.startsWith('OPENCODE_') && !safeOpenCodeEnv.has(name)) ||
    name.startsWith('ORCA_OPENCODE_') ||
    name.startsWith('ORCA_DATA_ACCOUNT_') ||
    alternateXdgRoots.includes(name) ||
    ['NODE_OPTIONS', 'BUN_OPTIONS', 'BUN_CONFIG_NO_ENV', 'BUN_CONFIG_CACHE_DIR'].includes(name)
  )
}

function splitLaunch(command: string, args: string, shell: AgentStartupShell) {
  if (/[\r\n]/u.test(command) || /[\r\n]/u.test(args)) {
    return null
  }
  const parsed = /^(&[ \t]+)?(?:"([^"]+)"|'([^']+)'|([^ \t]+))([ \t].*)?$/.exec(command.trim())
  const executable = parsed?.[2] ?? parsed?.[3] ?? parsed?.[4]
  if (
    !executable ||
    /[\r\n"'`$%!&|<>();^]/.test(executable) ||
    !/^opencode2?(?:\.(?:exe|cmd))?$/i.test(basename(executable)) ||
    (!isAbsolute(executable) && executable !== basename(executable)) ||
    (isAbsolute(executable) && !/^[a-z]:[\\/]/iu.test(executable)) ||
    (shell === 'cmd' && (parsed?.[1] || parsed?.[3])) ||
    (shell === 'powershell' && (parsed?.[2] || parsed?.[3]) && !parsed?.[1])
  ) {
    return null
  }
  const flags = `${parsed?.[5] ?? ''} ${args}`
    .trim()
    .split(/[ \t]+/)
    .filter(Boolean)
  return flags.length <= 1 && flags.every((flag) => flag === '--standalone')
    ? { executable, flags }
    : null
}

function providerKey(selection: NativeSelection): string | null {
  return /^[a-z0-9][a-z0-9-]{0,80}$/i.test(selection.providerId)
    ? `monica-${selection.providerId.toLowerCase()}`
    : null
}

function credentialToken(path: string | null): string | null {
  // OpenCode expands tokens on the serialized JSON text, before undoing JSON string escaping.
  return path && isAbsolute(path) && !/[{}"\p{Cc}]/u.test(path)
    ? `{file:${path.replaceAll('\\', '/')}}`
    : null
}

export function openCodeModelFields(
  selection: NativeSelection,
  credentialPath: string | null,
  canUseProvider: (id: string) => boolean
): NativeField[] | null {
  const id = providerKey(selection)
  const credential = credentialToken(credentialPath)
  if (
    !id ||
    !credential ||
    selection.protocol !== 'openai-chat' ||
    !selection.model ||
    /[#{}\p{Cc}]/u.test(selection.model) ||
    ['__proto__', 'constructor', 'prototype'].includes(selection.model) ||
    /\{(?:env|file):/u.test(selection.baseUrl) ||
    !canUseProvider(id)
  ) {
    return null
  }
  const provider = ['provider', id]
  return [
    { path: ['model'], value: `${id}/${selection.model}` },
    { path: [...provider, 'name'], value: 'Monica' },
    { path: [...provider, 'npm'], value: '@ai-sdk/openai-compatible' },
    { path: [...provider, 'options', 'baseURL'], value: selection.baseUrl },
    { path: [...provider, 'options', 'apiKey'], value: credential },
    { path: [...provider, 'models', selection.model, 'name'], value: selection.model }
  ]
}

export async function resolveOpenCodeTarget(
  input: NativeTargetInput,
  workdirs: readonly string[] = [input.cwd],
  shell: AgentStartupShell = 'powershell'
): Promise<NativeAvailability> {
  if (process.platform !== 'win32') {
    return {
      kind: 'unavailable',
      reason: process.platform === 'darwin' ? 'unverified' : 'unsupported-platform'
    }
  }
  const launch = splitLaunch(input.command, input.args, shell)
  if (!launch) {
    return { kind: 'unavailable', reason: 'launch-override' }
  }
  const { cwd, home } = input
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(input.env)) {
    const name = key.toUpperCase()
    if (name in env && env[name] !== value) {
      return { kind: 'unavailable', reason: 'config-override' }
    }
    env[name] = value
  }
  for (const [key, value] of Object.entries(input.agentEnv)) {
    const name = key.toUpperCase()
    if (name === 'PATH' || name === 'PATHEXT') {
      return { kind: 'unavailable', reason: 'launch-override' }
    }
    if ((!safeOpenCodeEnv.has(name) && value !== env[name]) || isOpenCodeOverride(name)) {
      return { kind: 'unavailable', reason: 'config-override' }
    }
  }
  if (
    !isAbsolute(home) ||
    !isAbsolute(cwd) ||
    Object.entries(env).some(([key, value]) => value !== undefined && isOpenCodeOverride(key)) ||
    [env.HOME, env.USERPROFILE].some(
      (value) =>
        value !== undefined && normalize(value).toLowerCase() !== normalize(home).toLowerCase()
    )
  ) {
    return { kind: 'unavailable', reason: 'config-override' }
  }
  try {
    const command = await resolveWindowsOpenCodeLaunch(launch.executable, {
      env,
      cwd,
      home,
      isConfigOverride: isOpenCodeOverride
    })
    if (command.kind !== 'ready') {
      return { kind: 'unavailable', reason: command.kind }
    }
    const found = await probeOpenCodeLaunchCapabilities({
      agent: input.agent,
      command: launch.executable,
      env: {
        ...env,
        MISE_AUTO_INSTALL: '0',
        MISE_EXEC_AUTO_INSTALL: '0',
        MISE_NOT_FOUND_AUTO_INSTALL: '0',
        AQUA_DISABLE_LAZY_INSTALL: 'true'
      },
      cwd,
      resolveExecutable: async () => command.executable
    })
    if (!found?.version || found.pluginApi === 'unknown') {
      return { kind: 'unavailable', reason: 'unknown-version' }
    }
    if (!verifiedVersions.has(found.version)) {
      return { kind: 'unavailable', reason: 'unverified' }
    }
    const standalone = launch.flags.includes('--standalone')
    const versionMatchesRow = (input.agent === 'opencode2') === (found.pluginApi === 'v2')
    if (!versionMatchesRow || standalone !== (found.pluginApi === 'v2')) {
      return { kind: 'unavailable', reason: 'launch-override' }
    }
    const config = await inspectOpenCodeConfig({
      workdirs,
      home: normalize(home),
      directory: resolveOpenCodeConfigDirectory(env, home),
      env
    })
    if (!config) {
      return { kind: 'unavailable', reason: 'config-override' }
    }
    return {
      kind: 'ready',
      target: {
        path: config.path,
        version: found.version,
        protocols,
        readers: ['opencode', 'opencode2'],
        credential: { kind: 'managed' },
        patches: (selection, credentialPath) =>
          openCodeModelFields(selection, credentialPath, config.canUseProvider)
      }
    }
  } catch {
    return { kind: 'unavailable', reason: 'unknown' }
  }
}

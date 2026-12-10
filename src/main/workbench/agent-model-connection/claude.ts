import { isAbsolute, join, relative } from 'node:path'
import { agentPermissionArgs } from '../../../shared/agent-launch/permissions/tui-agent-permission-choice'
import {
  tokenizeStartupCommand,
  type AgentStartupShell
} from '../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { probeClaudeCliVersion } from '../../claude/cli-capabilities/claude-hook-event-versions'
import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'
import { mergePersistedWindowsPathAsync } from '../../pty/environment/windows-environment-path'
import type { NativeAvailability, NativeTargetInput } from './native-target'
import {
  CLAUDE_GATEWAY_TOKEN,
  claudeHasSettingsOverride,
  hasClaudeEnvConflict,
  isClaudeRouteEnv
} from './claude-settings'
import {
  activeClaudeTokenDigest,
  hasClaudeShellProfile,
  readClaudeWindowsState,
  resolveStockWindowsClaude
} from './claude-windows-state'

// Exact IDs exercised with the Windows native CLI and independently seen at the gateway.
const verifiedModels = [
  'claude-haiku-4-5-20251001',
  'claude-opus-4-6',
  'claude-opus-5-5',
  'claude-sonnet-4-6',
  'claude-sonnet-5'
] as const
const verifiedModelIds: ReadonlySet<string> = new Set(verifiedModels)
const verifiedVersion = '2.1.337'
const allowedPermissionArgs = [
  '',
  ...(['ask', 'accept-edits', 'auto', 'full-access'] as const).map((choice) =>
    agentPermissionArgs('claude', choice)
  )
]

function anthropicGatewayRoot(baseUrl: string): string {
  const url = new URL(baseUrl)
  url.pathname = url.pathname.replace(/\/+$/u, '').replace(/\/v1$/u, '')
  return url.href.replace(/\/$/u, '')
}

export async function resolveClaudeTarget(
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
  const args = tokenizeStartupCommand(input.args, shell)
  if (
    input.command.trim().toLowerCase() !== 'claude' ||
    !args.ok ||
    args.spans.some((span) => span.divergesFromShell) ||
    /[\r\n;&|<>`$%!^()]/u.test(input.args) ||
    !allowedPermissionArgs.includes(args.tokens.join(' '))
  ) {
    return { kind: 'unavailable', reason: 'launch-override' }
  }
  if (
    !isAbsolute(input.home) ||
    input.managedClaude ||
    hasClaudeEnvConflict(input.env, input.agentEnv, input.home)
  ) {
    return { kind: 'unavailable', reason: 'config-override' }
  }

  try {
    if (!(await resolveCommandOnLocalPath('claude', { env: input.env, cwd: input.cwd }))) {
      return { kind: 'unavailable', reason: 'not-installed' }
    }
    const state = await readClaudeWindowsState(input.env, input.cwd)
    if (!state) {
      return { kind: 'unavailable', reason: 'unverified' }
    }
    const launch = await resolveStockWindowsClaude(state.Command, state.CmdCommand)
    if (launch.kind !== 'ready') {
      return { kind: 'unavailable', reason: launch.kind }
    }
    const ptyEnv = { ...input.env }
    await mergePersistedWindowsPathAsync(ptyEnv)
    const ptyCommand = await resolveCommandOnLocalPath('claude', { env: ptyEnv, cwd: input.cwd })
    if (
      !ptyCommand ||
      (await resolveStockWindowsClaude(state.Command, ptyCommand)).kind !== 'ready'
    ) {
      return { kind: 'unavailable', reason: 'launch-override' }
    }
    if (state.ShellOverride || (await hasClaudeShellProfile(state))) {
      return { kind: 'unavailable', reason: 'launch-override' }
    }
    const config = join(input.home, '.claude')
    if (
      state.Managed ||
      relative(input.home.toLowerCase(), state.UserProfile.toLowerCase()) !== '' ||
      state.Persisted.some(
        (name) =>
          (name.toUpperCase() !== CLAUDE_GATEWAY_TOKEN && isClaudeRouteEnv(name)) ||
          /^(HOME|USERPROFILE|XDG_CONFIG_HOME|GIT_DIR|GIT_COMMON_DIR|GIT_WORK_TREE|GIT_CEILING_DIRECTORIES)$/iu.test(
            name
          )
      ) ||
      (await claudeHasSettingsOverride(config, workdirs, state.ProgramFiles))
    ) {
      return { kind: 'unavailable', reason: 'config-override' }
    }
    const versionEnv = Object.fromEntries(
      Object.entries(input.env).filter(
        (entry): entry is [string, string] =>
          entry[1] !== undefined && entry[0].toUpperCase() !== CLAUDE_GATEWAY_TOKEN
      )
    )
    const version = await probeClaudeCliVersion(launch.executable, {
      cwd: input.cwd,
      env: versionEnv
    })
    if (!version) {
      return { kind: 'unavailable', reason: 'unknown-version' }
    }
    if (version !== verifiedVersion) {
      return { kind: 'unavailable', reason: 'unverified' }
    }
    return {
      kind: 'ready',
      target: {
        path: join(config, 'settings.json'),
        version,
        protocols: ['anthropic'],
        readers: ['claude'],
        models: verifiedModels,
        credential: {
          kind: 'environment',
          name: CLAUDE_GATEWAY_TOKEN,
          activeDigest: activeClaudeTokenDigest(input.env, state.TokenDigest)
        },
        patches: ({ protocol, baseUrl, model }) =>
          protocol === 'anthropic' && verifiedModelIds.has(model)
            ? [
                { path: ['model'], value: model },
                {
                  path: ['env', 'ANTHROPIC_BASE_URL'],
                  value: anthropicGatewayRoot(baseUrl)
                }
              ]
            : null
      }
    }
  } catch {
    return { kind: 'unavailable', reason: 'unknown' }
  }
}

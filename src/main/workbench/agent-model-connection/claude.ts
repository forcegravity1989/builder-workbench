import { isAbsolute, join } from 'node:path'
import type { AgentStartupShell } from '../../../shared/agent-launch/startup/tui-agent-startup-shell'
import {
  CLAUDE_MODEL_TIERS,
  resolveConnectionModel
} from '../../../shared/workbench/agent-model-connection'
import { probeClaudeCliVersion } from '../../claude/cli-capabilities/claude-hook-event-versions'
import { installedManagedAgentCommand } from '../../managed-agent-cli/managed-agent-cli-registry'
import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'
import {
  CLAUDE_AUTO_MODE_MODEL_FIELD,
  CLAUDE_AUTO_MODE_SERVER_FIELD,
  CLAUDE_SMALL_FAST_MODEL_FIELD,
  CLAUDE_SUBAGENT_MODEL_FIELD
} from './claude-env'
import { resolveStockWindowsClaude } from './claude-windows-state'
import {
  nativeEnvironmentNotices,
  nativeProbeCommand,
  nativeProbeEnvironment
} from './native-notices'
import { resolvePosixNativeLaunch } from './posix-native-launch'
import type {
  NativeAvailability,
  NativeField,
  NativeSelection,
  NativeTargetInput
} from './native-target'

export const CLAUDE_CONNECTION_CREDENTIAL_FIELDS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN'
] as const

export function claudeModelFields(
  { protocol, baseUrl, model, mappings, models, providerName }: NativeSelection,
  apiKey: string | null
): NativeField[] | null {
  if (protocol !== 'anthropic') {
    return null
  }
  const url = new URL(baseUrl)
  url.pathname = url.pathname.replace(/\/+$/u, '').replace(/\/v1$/u, '')
  const env = (name: string, value: string | undefined): NativeField => ({
    path: ['env', name],
    value
  })
  const tierModel = (tier: (typeof CLAUDE_MODEL_TIERS)[number]) =>
    resolveConnectionModel(mappings?.[tier], model)
  const classifierModel = mappings?.classifier
    ? resolveConnectionModel(mappings.classifier, model)
    : undefined
  const entry = (id: string, label: string) => ({
    model: id,
    label: providerName ? `${label} · ${providerName}` : label,
    description: 'via monica'
  })
  return [
    { path: ['model'], value: model },
    ...(mappings?.advisor === undefined
      ? []
      : [{ path: ['advisorModel'], value: resolveConnectionModel(mappings.advisor, model) }]),
    ...(models === undefined
      ? []
      : [
          {
            path: ['modelPicker'],
            value: {
              replaceBuiltInOptions: true,
              options: [
                ...models.map((id) => entry(id, id)),
                ...CLAUDE_MODEL_TIERS.map((tier) =>
                  entry(tier, `${tierModel(tier)}（${tier[0].toUpperCase()}${tier.slice(1)}）`)
                )
              ]
            }
          }
        ]),
    env('ANTHROPIC_BASE_URL', url.href.replace(/\/$/u, '')),
    ...(apiKey ? CLAUDE_CONNECTION_CREDENTIAL_FIELDS.map((name) => env(name, apiKey)) : []),
    ...CLAUDE_MODEL_TIERS.map((tier) =>
      env(`ANTHROPIC_DEFAULT_${tier.toUpperCase()}_MODEL`, tierModel(tier))
    ),
    env(CLAUDE_SMALL_FAST_MODEL_FIELD, tierModel('haiku')),
    ...(mappings?.subagent === undefined
      ? []
      : [env(CLAUDE_SUBAGENT_MODEL_FIELD, resolveConnectionModel(mappings.subagent, model))]),
    ...(mappings?.classifier === undefined
      ? []
      : [env(CLAUDE_AUTO_MODE_MODEL_FIELD, classifierModel)]),
    ...(classifierModel ? [env(CLAUDE_AUTO_MODE_SERVER_FIELD, '0')] : [])
  ]
}

export async function resolveClaudeTarget(
  input: NativeTargetInput,
  _workdirs: readonly string[] = [input.cwd],
  _shell?: AgentStartupShell
): Promise<NativeAvailability> {
  if (!isAbsolute(input.home)) {
    return { kind: 'unavailable', reason: 'config-override' }
  }
  try {
    const env = nativeProbeEnvironment(input.env, input.home)
    const command = nativeProbeCommand(input.command, 'claude')
    const found = await resolveCommandOnLocalPath(command, { env, cwd: input.home })
    const path = found ?? (command === 'claude' ? installedManagedAgentCommand('claude') : null)
    if (!path) {
      return { kind: 'unavailable', reason: 'not-installed' }
    }
    const launch =
      process.platform === 'win32'
        ? await resolveStockWindowsClaude(path, path)
        : await resolvePosixNativeLaunch(found ? command : path, {
            env,
            cwd: input.home,
            home: input.home,
            isConfigOverride: () => false
          })
    if (launch.kind !== 'ready') {
      return { kind: 'unavailable', reason: launch.kind }
    }
    const version = await probeClaudeCliVersion(launch.executable, { cwd: input.home, env })
    if (!version) {
      return { kind: 'unavailable', reason: 'unknown-version' }
    }
    return {
      kind: 'ready',
      target: {
        path: join(input.home, '.claude', 'settings.json'),
        version,
        protocols: ['anthropic'],
        readers: ['claude'],
        notices: nativeEnvironmentNotices(input),
        credential: { kind: 'settings' },
        patches: claudeModelFields
      }
    }
  } catch {
    return { kind: 'unavailable', reason: 'unknown' }
  }
}

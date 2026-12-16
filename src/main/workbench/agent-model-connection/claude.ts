import { isAbsolute, join } from 'node:path'
import type { AgentStartupShell } from '../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { probeClaudeCliVersion } from '../../claude/cli-capabilities/claude-hook-event-versions'
import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'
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

export function claudeModelFields(
  { protocol, baseUrl, model, mappings }: NativeSelection,
  apiKey: string | null
): NativeField[] | null {
  if (protocol !== 'anthropic') {
    return null
  }
  const url = new URL(baseUrl)
  url.pathname = url.pathname.replace(/\/+$/u, '').replace(/\/v1$/u, '')
  return [
    { path: ['model'], value: model },
    { path: ['env', 'ANTHROPIC_BASE_URL'], value: url.href.replace(/\/$/u, '') },
    ...(apiKey ? [{ path: ['env', 'ANTHROPIC_API_KEY'], value: apiKey }] : []),
    ...(['haiku', 'sonnet', 'opus', 'fable'] as const).flatMap((field) =>
      mappings?.[field]
        ? [
            {
              path: ['env', `ANTHROPIC_DEFAULT_${field.toUpperCase()}_MODEL`],
              value: mappings[field] === '$default' ? model : mappings[field]
            }
          ]
        : []
    )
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
    const path = await resolveCommandOnLocalPath(command, { env, cwd: input.home })
    if (!path) {
      return { kind: 'unavailable', reason: 'not-installed' }
    }
    const launch =
      process.platform === 'win32'
        ? await resolveStockWindowsClaude(path, path)
        : await resolvePosixNativeLaunch(command, {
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

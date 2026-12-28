import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { runProcess } from '@orca/process-host'
import {
  hasReachedAppVersion,
  parseCliVersion
} from '../../../shared/app-lifecycle/identity/app-version'
import { resolveGrokHomeDir } from '../../../shared/agent-hook-listener/providers/grok/grok-session-paths'
import { fileIdentityKey } from '../../filesystem/file-identity-key'
import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'
import { installedManagedAgentCommand } from '../../managed-agent-cli/managed-agent-cli-registry'
import { copilotModelFields } from './copilot-registry'
import { grokModelFields } from './grok-config'
import { canonicalNativePath } from './native-config'
import {
  nativeEnvironmentNotices,
  nativeProbeCommand,
  nativeProbeEnvironment
} from './native-notices'
import type { NativeAvailability, NativeTargetInput } from './native-target'

type ByokAgent = 'copilot' | 'grok'
const protocols = ['openai-chat', 'openai-responses', 'anthropic'] as const
const versionLine: Record<ByokAgent, RegExp> = {
  copilot: /^GitHub Copilot CLI\s+\S+/imu,
  grok: /^grok\s+\S+/imu
}

async function probeVersion(
  agent: ByokAgent,
  program: string,
  env: NodeJS.ProcessEnv,
  cwd: string
): Promise<string | null> {
  const executable = await realpath(program)
  const stat = await lstat(executable)
  const accepted =
    process.platform === 'win32'
      ? basename(executable).toLowerCase() === `${agent}.exe`
      : basename(executable) === agent && (stat.mode & 0o111) !== 0
  if (!stat.isFile() || !accepted) {
    return null
  }
  const result = await runProcess({
    program: executable,
    args: ['--version'],
    env,
    cwd,
    timeoutMs: 5_000,
    maxOutputBytes: 4_096,
    terminationBarrier: true
  })
  if (result.code !== 0) {
    return null
  }
  return parseCliVersion(versionLine[agent].exec(`${result.stdout}\n${result.stderr}`)?.[0])
}

export async function resolveByokTarget(
  input: NativeTargetInput,
  agent: ByokAgent
): Promise<NativeAvailability> {
  if (!isAbsolute(input.home)) {
    return { kind: 'unavailable', reason: 'config-override' }
  }
  const env = nativeProbeEnvironment(input.env, input.home)
  try {
    const found = await resolveCommandOnLocalPath(nativeProbeCommand(input.command, agent), {
      env,
      cwd: input.home
    })
    const managed = installedManagedAgentCommand(agent)
    if (!found && !managed) {
      return { kind: 'unavailable', reason: 'not-installed' }
    }
    const version =
      (found && (await probeVersion(agent, found, env, input.home))) ||
      (managed && managed !== found ? await probeVersion(agent, managed, env, input.home) : null)
    if (!version || !hasReachedAppVersion(version, agent === 'copilot' ? '1.0.129' : '2.0.15')) {
      return { kind: 'unavailable', reason: 'unknown-version' }
    }
    const path =
      agent === 'copilot'
        ? join(input.home, '.copilot', 'settings.json')
        : join(resolveGrokHomeDir({}, input.home), 'config.toml')
    // settings.json can be a symlink, but the registry must stay under Copilot's actual config directory.
    if (
      agent === 'copilot' &&
      fileIdentityKey(dirname(await canonicalNativePath(path))) !==
        fileIdentityKey(await canonicalNativePath(dirname(path)))
    ) {
      return { kind: 'unavailable', reason: 'config-override' }
    }
    return {
      kind: 'ready',
      target: {
        path,
        version,
        protocols,
        readers: [agent],
        notices: nativeEnvironmentNotices(input),
        credential: { kind: 'inline-byok' },
        patches: agent === 'copilot' ? copilotModelFields : grokModelFields
      }
    }
  } catch {
    return { kind: 'unavailable', reason: 'unknown' }
  }
}

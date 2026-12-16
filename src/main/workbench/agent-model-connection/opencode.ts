import { isAbsolute } from 'node:path'
import type { AgentStartupShell } from '../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { isOpenCodeModelConnectionId } from '../../../shared/workbench/agent-model-connection'
import { probeOpenCodeLaunchCapabilities } from '../../opencode/model-launch/opencode-launch-capabilities'
import type {
  NativeAvailability,
  NativeField,
  NativeSelection,
  NativeTargetInput
} from './native-target'
import { inspectOpenCodeConfig } from './opencode-config'
import { resolveWindowsOpenCodeLaunch } from './opencode-windows'
import { resolvePosixNativeLaunch } from './posix-native-launch'
import {
  defaultConfigDirectory,
  nativeEnvironmentNotices,
  nativeProbeCommand,
  nativeProbeEnvironment
} from './native-notices'

function credentialToken(path: string | null): string | null {
  return path && isAbsolute(path) && !/[{}"\p{Cc}]/u.test(path)
    ? `{file:${path.replaceAll('\\', '/')}}`
    : null
}

export function openCodeModelFields(
  selection: NativeSelection,
  credentialPath: string | null,
  canUseProvider: (id: string) => boolean,
  format: 'v1' | 'v2' = 'v1'
): NativeField[] | null {
  const id = /^[a-z0-9][a-z0-9-]{0,80}$/iu.test(selection.providerId)
    ? `monica-${selection.providerId.toLowerCase()}`
    : null
  const credential = credentialToken(credentialPath)
  if (
    !id ||
    (credentialPath !== null && !credential) ||
    selection.protocol !== 'openai-chat' ||
    !isOpenCodeModelConnectionId(selection.model) ||
    /\{(?:env|file):/u.test(selection.baseUrl) ||
    !canUseProvider(id)
  ) {
    return null
  }
  const provider = [format === 'v2' ? 'providers' : 'provider', id]
  const models = [
    ...new Set([
      selection.model,
      ...Object.values(selection.mappings ?? {}).map((model) =>
        model === '$default' ? selection.model : model
      )
    ])
  ]
  if (models.some((model) => !isOpenCodeModelConnectionId(model))) {
    return null
  }
  return [
    { path: ['model'], value: `${id}/${selection.model}` },
    { path: [...provider, 'name'], value: 'Monica' },
    {
      path: [...provider, format === 'v2' ? 'package' : 'npm'],
      value:
        format === 'v2' ? '@opencode/ai/providers/openai-compatible' : '@ai-sdk/openai-compatible'
    },
    {
      path: [...provider, format === 'v2' ? 'settings' : 'options', 'baseURL'],
      value: selection.baseUrl
    },
    ...(credential
      ? [
          {
            path: [...provider, format === 'v2' ? 'settings' : 'options', 'apiKey'],
            value: credential
          }
        ]
      : []),
    ...models.map((model) => ({ path: [...provider, 'models', model, 'name'], value: model })),
    ...(selection.mappings?.small
      ? [
          {
            path: format === 'v2' ? ['agents', 'title', 'model'] : ['small_model'],
            value: `${id}/${selection.mappings.small === '$default' ? selection.model : selection.mappings.small}`
          }
        ]
      : [])
  ]
}

export async function resolveOpenCodeTarget(
  input: NativeTargetInput,
  workdirs: readonly string[] = [input.cwd],
  _shell?: AgentStartupShell
): Promise<NativeAvailability> {
  try {
    const env = nativeProbeEnvironment(input.env, input.home)
    const configured = nativeProbeCommand(
      input.command,
      input.agent === 'opencode2' ? 'opencode2' : 'opencode',
      ['opencode', 'opencode2']
    )
    const options = { env, cwd: input.home, home: input.home, isConfigOverride: () => false }
    let command =
      process.platform === 'win32'
        ? await resolveWindowsOpenCodeLaunch(configured, options)
        : await resolvePosixNativeLaunch(configured, options)
    let name = configured
    if (
      command.kind === 'not-installed' &&
      input.agent === 'opencode2' &&
      configured !== 'opencode'
    ) {
      name = 'opencode'
      command =
        process.platform === 'win32'
          ? await resolveWindowsOpenCodeLaunch(name, options)
          : await resolvePosixNativeLaunch(name, options)
    }
    if (command.kind !== 'ready') {
      return { kind: 'unavailable', reason: command.kind }
    }
    const executable = command.executable
    const found = await probeOpenCodeLaunchCapabilities({
      agent: input.agent,
      command: name,
      env,
      cwd: input.home,
      resolveExecutable: async () => executable
    })
    if (
      !found?.version ||
      found.pluginApi === 'unknown' ||
      (input.agent === 'opencode2') !== (found.pluginApi === 'v2')
    ) {
      return { kind: 'unavailable', reason: 'unknown-version' }
    }
    const config = await inspectOpenCodeConfig({
      workdirs,
      home: input.home,
      directory: defaultConfigDirectory(input.home),
      env: input.env
    })
    if (!config) {
      return { kind: 'unavailable', reason: 'unknown' }
    }
    return {
      kind: 'ready',
      target: {
        path: config.path,
        version: found.version,
        protocols: ['openai-chat'],
        readers: ['opencode', 'opencode2'],
        credential: { kind: 'managed' },
        notices: [
          ...nativeEnvironmentNotices(input),
          ...config.notices,
          ...(config.format === 'v2' && input.agent === 'opencode'
            ? [
                {
                  kind: 'runtime' as const,
                  source: config.path,
                  message:
                    '此文件使用 V2 原生格式。V1 客户端可能不读取该接入；保存不证明 V1 会话兼容。'
                }
              ]
            : [])
        ],
        patches: (selection, credentialPath, previous) =>
          openCodeModelFields(
            selection,
            credentialPath,
            (id) => config.canUseProvider(id, previous?.providerId === selection.providerId),
            config.formatFor(`monica-${selection.providerId.toLowerCase()}`)
          )
      }
    }
  } catch {
    return { kind: 'unavailable', reason: 'unknown' }
  }
}

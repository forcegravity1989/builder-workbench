import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ModelConnectionNotice } from '../../../shared/workbench/agent-model-connection'
import { ancestry } from '../../native-chat/agent-model-catalog/agent-project-model-override'
import { openCodeConfigMayPickModel } from '../../native-chat/agent-model-catalog/agent-project-model-config-keys'
import { openCodeModelConfigFiles } from '../../opencode/model-launch/opencode-model-config-files'
import { parseNativeConfig, readField, readPrivateRegularFile } from './native-config'

export type OpenCodeConfigFormat = 'v1' | 'v2'

export async function inspectOpenCodeConfig(input: {
  workdirs: readonly string[]
  home: string
  directory: string
  env: NodeJS.ProcessEnv
}): Promise<{
  path: string
  format: OpenCodeConfigFormat
  formatFor(id: string): OpenCodeConfigFormat
  notices: ModelConnectionNotice[]
  canUseProvider(id: string, owned?: boolean): boolean
} | null> {
  const { workdirs, home, directory, env } = input
  try {
    const jsonc = join(directory, 'opencode.jsonc')
    const json = join(directory, 'opencode.json')
    const left = await readPrivateRegularFile(jsonc)
    const right = await readPrivateRegularFile(json)
    const path = left !== null || right === null ? jsonc : json
    const config = parseNativeConfig(left ?? right)
    const native = readField(config, ['providers'])
    const legacy = readField(config, ['provider'])
    for (const value of [native, legacy]) {
      if (
        value !== undefined &&
        (value === null || typeof value !== 'object' || Array.isArray(value))
      ) {
        return null
      }
    }
    const format = native !== undefined ? 'v2' : 'v1'
    const notices: ModelConnectionNotice[] = []
    const add = (source: string, message: string) =>
      notices.push({ kind: 'runtime', source, message })
    if (left !== null && right !== null) {
      add(json, 'JSON 与 JSONC 同时存在。本次只管理 JSONC，保留 JSON；其他层的会话效果须另行核对。')
    }
    for (const key of [
      'agents',
      'agent',
      'default_agent',
      'enabled_providers',
      'disabled_providers',
      'plugins',
      'plugin'
    ]) {
      if (readField(config, [key]) !== undefined) {
        add(`${path} · ${key}`, '原生模型选择、策略或插件可能影响新会话。不会自动清理这些设置。')
      }
    }
    const externalEnv = Object.fromEntries(
      Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)
    )
    const candidates = new Set(
      workdirs.flatMap((cwd) =>
        openCodeModelConfigFiles({ env: externalEnv, homePath: home, directory: cwd })
      )
    )
    for (const candidate of candidates) {
      if (candidate === path || (candidate === json && left !== null && right !== null)) {
        continue
      }
      try {
        const text = await readPrivateRegularFile(candidate)
        if (text !== null && openCodeConfigMayPickModel(text)) {
          add(candidate, '此配置可能覆盖本机默认值。本次不修改它，会话生效未确认。')
        }
      } catch {
        add(candidate, '无法读取此覆盖来源，不能确认会话效果；本次仍只管理默认文件。')
      }
    }
    for (const root of new Set([
      directory,
      ...workdirs.flatMap((cwd) => ancestry(cwd).map((dir) => join(dir, '.opencode')))
    ])) {
      for (const name of [
        'plugins',
        'plugin',
        'agents',
        'agent',
        'service.json',
        'tui.json',
        'tui.jsonc'
      ]) {
        const source = join(root, name)
        if (
          await lstat(source).then(
            () => true,
            () => false
          )
        ) {
          add(source, '此客户端、插件或服务设置可能影响会话；存在不等于必然覆盖。本次不修改它。')
        }
      }
    }
    return {
      path,
      format,
      formatFor(id) {
        return readField(config, ['provider', id]) !== undefined &&
          readField(config, ['providers', id]) === undefined
          ? 'v1'
          : format
      },
      notices: notices.slice(0, 64),
      canUseProvider(id, owned = false) {
        const nativeEntry = readField(config, ['providers', id])
        const legacyEntry = readField(config, ['provider', id])
        const primary = nativeEntry ?? legacyEntry
        return (
          !(nativeEntry !== undefined && legacyEntry !== undefined) &&
          (primary === undefined ||
            (owned &&
              typeof primary === 'object' &&
              primary !== null &&
              !Array.isArray(primary) &&
              primary.name === 'Monica'))
        )
      }
    }
  } catch {
    return null
  }
}

import { readFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import { isDefinitiveAbsence } from '../../../shared/errors/definitive-filesystem-absence'
import { isWindowsNativeHookGuardForExecutable } from '../../agent-hooks/installation/commands/windows-native-hook-guard-command'
import { WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME } from '../../agent-hooks/installation/commands/windows-native-hook-executable'
import {
  isPlainObject,
  parseHooksJsonText
} from '../../agent-hooks/installation/configuration/hooks-json-read'
import { writeHooksJsonAsync } from '../../agent-hooks/installation/configuration/hooks-json-write-async'
import { getWindowsManagedLifecycleHook } from './hook-settings'

export async function refreshWindowsClaudeHookConfig(
  configPath: string,
  scriptPath: string
): Promise<void> {
  const raw = await readFile(configPath, 'utf8').catch((error: unknown) => {
    if (isDefinitiveAbsence(error)) {
      return null
    }
    throw error
  })
  const config = raw === null ? null : parseHooksJsonText(raw)
  if (raw === null || !config || !isPlainObject(config.hooks)) {
    return
  }

  const exePath = win32.join(win32.dirname(scriptPath), WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME)
  const { command } = getWindowsManagedLifecycleHook(scriptPath)
  let changed = false
  for (const definitions of Object.values(config.hooks)) {
    if (!Array.isArray(definitions)) {
      continue
    }
    for (const definition of definitions) {
      if (!isPlainObject(definition) || !Array.isArray(definition.hooks)) {
        continue
      }
      definition.hooks = definition.hooks.map((hook) => {
        if (
          !isPlainObject(hook) ||
          hook.type !== 'command' ||
          typeof hook.command !== 'string' ||
          !Array.isArray(hook.args) ||
          !hook.args.every((arg) => typeof arg === 'string')
        ) {
          return hook
        }
        if (!isWindowsNativeHookGuardForExecutable(hook.command, hook.args, exePath, 'claude')) {
          return hook
        }
        changed = true
        const replacement = { ...hook }
        delete replacement.args
        return { ...replacement, command }
      })
    }
  }
  if (changed) {
    await writeHooksJsonAsync(configPath, config, { expectedRaw: raw })
  }
}

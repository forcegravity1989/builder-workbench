import { removeManagedCommands } from '../../../agent-hooks/installation/commands/managed-hook-command-matching'
import type { HookDefinition } from '../../../agent-hooks/installation/configuration/hook-config-schema'
import { readHooksJsonWithRaw } from '../../../agent-hooks/installation/configuration/hooks-json-read'
import type { CodexEventLabel, CodexTrustEntry } from '../toml/config-toml-trust'
import { getExplicitHomeCodexHookSourcePath as getCodexExplicitHomeHookSourcePath } from '../identity/codex-trust-identity'
import {
  createCodexHookTrustEntry,
  getCodexUserHookMirrorSignature
} from '../../hooks/definitions/codex-hook-identity'
import {
  CODEX_PLUGIN_ONLY_HOOK_PLACEHOLDERS,
  getConfigPath,
  getSystemCodexConfigTomlPath,
  getSystemConfigPath
} from '../../hooks/definitions/codex-hook-definition'
import { readObservedFileSync as readFileSync } from '../../../filesystem/file-content-observation'
import {
  extractInlineTomlHooks,
  hasAnyHookEntries,
  isCodexHooksFeatureDisabled
} from '../../configuration/toml/config-toml-inline-hooks'
import {
  getTrustedSystemUserHookSignatures,
  type TrustedSystemHookSignatureState
} from './codex-hook-system-trust'

type MirroredRuntimeUserHookTrustEntry = {
  entry: CodexTrustEntry
  enabled: boolean
}

function commandUsesCodexPluginOnlyPlaceholder(command: string | undefined): boolean {
  return (
    typeof command === 'string' &&
    CODEX_PLUGIN_ONLY_HOOK_PLACEHOLDERS.some((placeholder) => command.includes(placeholder))
  )
}

function removeCodexPluginEnvironmentCommands(definitions: HookDefinition[]): HookDefinition[] {
  // Plugin placeholders do not resolve in plain hooks.json and would cause exit 127.
  return removeManagedCommands(definitions, commandUsesCodexPluginOnlyPlaceholder)
}

export function getRuntimeHooksWithSystemUserHooks(
  runtimeHooks: Record<string, HookDefinition[]> | undefined,
  isManagedCommand: (command: string | undefined) => boolean,
  runtimeConfigPath: string = getConfigPath(),
  options: { includeInlineTomlHooks?: boolean } = {}
): {
  hooks: Record<string, HookDefinition[]>
  trustEntries: MirroredRuntimeUserHookTrustEntry[]
} | null {
  const systemConfigPath = getSystemConfigPath()
  if (systemConfigPath === runtimeConfigPath) {
    return { hooks: { ...runtimeHooks }, trustEntries: [] }
  }

  const { raw: systemRaw, config: systemConfig } = readHooksJsonWithRaw(systemConfigPath)
  if (!systemConfig && systemRaw === null) {
    // Preserve last-known runtime hooks when the system source is unreadable.
    return null
  }
  const systemJsonHooks = systemConfig?.hooks ?? {}
  const shouldConsolidateInlineTomlHooks =
    options.includeInlineTomlHooks === true || hasAnyHookEntries(systemJsonHooks)
  const systemConfigTomlPath = getSystemCodexConfigTomlPath()
  const inlineTomlHooks = shouldConsolidateInlineTomlHooks
    ? readSystemInlineTomlHooks(systemConfigTomlPath)
    : {}
  if (!hasAnyHookEntries(systemJsonHooks) && !hasAnyHookEntries(inlineTomlHooks)) {
    return { hooks: {}, trustEntries: [] }
  }

  const nextHooks: Record<string, HookDefinition[]> = {}
  const trustedSystemHookSignatures = getTrustedSystemUserHookSignatures(
    systemConfigPath,
    systemJsonHooks,
    isManagedCommand
  )
  if (hasAnyHookEntries(inlineTomlHooks)) {
    for (const [signature, state] of getTrustedSystemUserHookSignatures(
      systemConfigTomlPath,
      inlineTomlHooks,
      isManagedCommand
    )) {
      if (state.enabled || !trustedSystemHookSignatures.has(signature)) {
        trustedSystemHookSignatures.set(signature, state)
      }
    }
  }
  const eventNames = new Set([...Object.keys(systemJsonHooks), ...Object.keys(inlineTomlHooks)])
  for (const eventName of eventNames) {
    const jsonDefinitions = Array.isArray(systemJsonHooks[eventName])
      ? systemJsonHooks[eventName]
      : []
    const tomlDefinitions = Array.isArray(inlineTomlHooks[eventName])
      ? inlineTomlHooks[eventName]
      : []
    const combinedDefinitions = [...jsonDefinitions, ...tomlDefinitions]
    if (combinedDefinitions.length === 0) {
      continue
    }

    const systemUserDefinitions = removeCodexPluginEnvironmentCommands(
      removeManagedCommands(combinedDefinitions, isManagedCommand)
    )
    if (systemUserDefinitions.length === 0) {
      continue
    }

    // Rebuild from system hooks so deleted or edited entries cannot survive in the runtime copy.
    nextHooks[eventName] = dedupeHookDefinitions(systemUserDefinitions)
  }

  return {
    hooks: nextHooks,
    trustEntries: collectMirroredRuntimeUserHookTrustEntries(
      runtimeConfigPath,
      nextHooks,
      trustedSystemHookSignatures,
      isManagedCommand
    )
  }
}

function readSystemInlineTomlHooks(systemConfigTomlPath: string): Record<string, HookDefinition[]> {
  try {
    const rawToml = readFileSync(systemConfigTomlPath, 'utf-8')
    // Respect `[features].hooks = false`: do not backfill inline TOML hooks while hooks are disabled.
    if (isCodexHooksFeatureDisabled(rawToml)) {
      return {}
    }
    return extractInlineTomlHooks(rawToml)
  } catch {
    return {}
  }
}

function collectMirroredRuntimeUserHookTrustEntries(
  runtimeConfigPath: string,
  runtimeHooks: Record<string, HookDefinition[]>,
  trustedSystemHookSignatures: ReadonlyMap<string, TrustedSystemHookSignatureState>,
  isManagedCommand: (command: string | undefined) => boolean
): MirroredRuntimeUserHookTrustEntry[] {
  if (trustedSystemHookSignatures.size === 0) {
    return []
  }

  const entries: MirroredRuntimeUserHookTrustEntry[] = []
  const trustSourcePath = getCodexExplicitHomeHookSourcePath(runtimeConfigPath)
  for (const [eventName, definitions] of Object.entries(runtimeHooks)) {
    if (!Array.isArray(definitions)) {
      continue
    }
    definitions.forEach((definition, groupIndex) => {
      const hooks = Array.isArray(definition.hooks) ? definition.hooks : []
      hooks.forEach((hook, handlerIndex) => {
        if (isManagedCommand(hook.command)) {
          return
        }
        const entry = createCodexHookTrustEntry(
          trustSourcePath,
          eventName,
          groupIndex,
          handlerIndex,
          definition,
          hook
        )
        if (!entry) {
          return
        }
        const signature = getCodexUserHookMirrorSignature(entry)
        const state = trustedSystemHookSignatures.get(signature)
        if (state !== undefined) {
          entries.push({
            entry: { ...entry, trustedHash: state.trustedHash },
            enabled: state.enabled
          })
        }
      })
    })
  }
  return entries
}

export function moveMirroredRuntimeUserTrustAfterManagedStatusHook(
  entries: readonly MirroredRuntimeUserHookTrustEntry[],
  statusHookLabels: ReadonlySet<CodexEventLabel>
): MirroredRuntimeUserHookTrustEntry[] {
  return entries.map(({ entry, enabled }) => {
    if (!statusHookLabels.has(entry.eventLabel)) {
      return { entry, enabled }
    }
    return {
      entry: { ...entry, groupIndex: entry.groupIndex + 1 },
      enabled
    }
  })
}

function dedupeHookDefinitions(definitions: readonly HookDefinition[]): HookDefinition[] {
  const seen = new Set<string>()
  return definitions.filter((definition) => {
    const key = JSON.stringify(definition)
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}

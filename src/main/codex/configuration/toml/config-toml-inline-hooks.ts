import { parse as parseToml } from 'smol-toml'
import type {
  HookCommandConfig,
  HookDefinition
} from '../../../agent-hooks/installation/configuration/hook-config-schema'
import {
  isPlainObject,
  readHooksJson
} from '../../../agent-hooks/installation/configuration/hooks-json-read'
import { CODEX_HOOK_EVENT_LABEL } from '../../hooks/definitions/codex-hook-identity'
import {
  getTomlSections,
  joinTomlBlocks,
  type TomlSection
} from './config-toml-runtime-owned-sections'

function isAllowedCodexHookEventName(name: string | undefined): name is string {
  return typeof name === 'string' && Object.hasOwn(CODEX_HOOK_EVENT_LABEL, name)
}

/**
 * True only for valid inline hook array-of-tables: `[[hooks.<Event>]]` or `[[hooks.<Event>.hooks]]`
 * where `<Event>` is a known Codex hook event. Plain tables (`[hooks.custom]`, `[hooks.state.*]`)
 * and unknown array tables (`[[hooks.custom]]`) are strictly excluded.
 */
export function isInlineHookDefinitionTomlSection(section: TomlSection): boolean {
  const table = section.table
  if (!table || !table.isArray || table.segments[0] !== 'hooks') {
    return false
  }
  if (!isAllowedCodexHookEventName(table.segments[1])) {
    return false
  }
  return (
    table.segments.length === 2 || (table.segments.length === 3 && table.segments[2] === 'hooks')
  )
}

/** True when `[features]` explicitly disables Codex hooks (`hooks = false`, or legacy `codex_hooks = false`). */
export function isCodexHooksFeatureDisabled(config: string): boolean {
  if (!config.includes('hooks') && !config.includes('codex_hooks')) {
    return false
  }
  let parsed: unknown
  try {
    parsed = parseToml(config)
  } catch {
    return false
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.features)) {
    return false
  }
  if (typeof parsed.features.hooks === 'boolean') {
    return parsed.features.hooks === false
  }
  return parsed.features.codex_hooks === false
}

/** Removes only allowed `[[hooks.<Event>]]` / `[[hooks.<Event>.hooks]]` array tables while preserving `[hooks.state.*]`, plain `[hooks.*]` tables, unknown tables, comments, and multiline strings. */
export function stripInlineHookDefinitionTomlSections(config: string): string {
  const sections = getTomlSections(config)
  if (!sections.some(isInlineHookDefinitionTomlSection)) {
    return config
  }
  const lines = config.split('\n')
  const firstSectionIndex = sections[0]?.start ?? -1
  const preamble = firstSectionIndex === -1 ? config : lines.slice(0, firstSectionIndex).join('\n')
  return joinTomlBlocks([
    preamble,
    ...sections
      .filter((section) => !isInlineHookDefinitionTomlSection(section))
      .map((section) => section.block)
  ])
}

/** Parses allowed inline `[[hooks.<Event>]]` definitions from a Codex `config.toml`, ignoring `[hooks.state.*]`, plain tables, and unknown events. */
export function extractInlineTomlHooks(config: string): Record<string, HookDefinition[]> {
  if (!config.includes('hooks')) {
    return {}
  }
  let parsed: unknown
  try {
    parsed = parseToml(config)
  } catch {
    return {}
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.hooks)) {
    return {}
  }
  const result: Record<string, HookDefinition[]> = {}
  for (const [eventName, rawDefinitions] of Object.entries(parsed.hooks)) {
    if (!isAllowedCodexHookEventName(eventName) || !Array.isArray(rawDefinitions)) {
      continue
    }
    const definitions = rawDefinitions.flatMap((entry) => normalizeTomlHookDefinition(entry))
    if (definitions.length > 0) {
      result[eventName] = definitions
    }
  }
  return result
}

function normalizeTomlHookDefinition(entry: unknown): HookDefinition[] {
  if (!isPlainObject(entry)) {
    return []
  }
  const definition: HookDefinition = {}
  for (const [key, value] of Object.entries(entry)) {
    if (key === 'hooks') {
      if (Array.isArray(value)) {
        const handlers = value.filter((item): item is HookCommandConfig => isPlainObject(item))
        if (handlers.length > 0) {
          definition.hooks = handlers.map((handler) => ({ ...handler }))
        }
      }
      continue
    }
    definition[key] = value
  }
  return Object.keys(definition).length > 0 ? [definition] : []
}

export function hasAnyHookEntries(hooks: Record<string, HookDefinition[]> | undefined): boolean {
  if (!hooks) {
    return false
  }
  return Object.values(hooks).some(
    (definitions) => Array.isArray(definitions) && definitions.length > 0
  )
}

export function hasHooksJsonEntries(hooksJsonPath: string): boolean {
  const config = readHooksJson(hooksJsonPath)
  return hasAnyHookEntries(config?.hooks)
}

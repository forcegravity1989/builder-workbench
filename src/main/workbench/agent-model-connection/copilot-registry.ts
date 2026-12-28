import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { applyEdits, modify } from 'jsonc-parser'
import { readField, parseNativeConfig } from './native-config'
import type { JsonValue, NativeField, NativeSelection } from './native-target'

export type RegistryRow = Record<string, JsonValue>
export type CopilotRegistration = {
  provider: RegistryRow & { name: string }
  models: (RegistryRow & { id: string })[]
}
export type CopilotAppliedRegistry = {
  path: string
  registration: CopilotRegistration
  created: boolean
  originalTables: Record<RegistryTable, 'absent' | 'null' | 'array'>
}
export type CopilotRegistryPlan = {
  path: string
  before: string | null
  bridge: string | null
  after: string | null
}

export function copilotRegistryPath(settingsPath: string): string {
  return join(dirname(settingsPath), 'providers.json')
}

function modelId(namespace: string, model: string): string {
  return `${namespace}-${createHash('sha256').update(model).digest('hex').slice(0, 24)}`
}

export function copilotModelFields(selection: NativeSelection): NativeField[] | null {
  if (!selection.nativeNamespace || !selection.models?.length || selection.protocol === 'gemini') {
    return null
  }
  const { nativeNamespace } = selection
  return [
    { path: ['model'], value: `${nativeNamespace}/${modelId(nativeNamespace, selection.model)}` }
  ]
}

export function copilotRegistration(
  selection: NativeSelection,
  key: string | null
): CopilotRegistration | null {
  const name = selection.nativeNamespace
  if (!name || !selection.models?.length || selection.protocol === 'gemini') {
    return null
  }
  const type = selection.protocol === 'anthropic' ? 'anthropic' : 'openai'
  const baseUrl = new URL(selection.baseUrl)
  if (type === 'anthropic') {
    baseUrl.pathname = baseUrl.pathname.replace(/\/v1\/?$/u, '')
  }
  return {
    provider: {
      name,
      type,
      baseUrl: baseUrl.href.replace(/\/$/u, ''),
      ...(selection.protocol === 'openai-responses' ? { wireApi: 'responses' } : {}),
      ...(key ? { apiKey: key } : {})
    },
    models: selection.models.map((model) => ({
      id: modelId(name, model),
      provider: name,
      wireModel: model,
      name: model
    }))
  }
}

function modelIdentity({ provider, id }: RegistryRow): string {
  if (typeof provider !== 'string' || typeof id !== 'string') {
    throw new Error('Invalid Copilot model identity')
  }
  return JSON.stringify([provider, id])
}

const providerIdentity = ({ name }: RegistryRow): string => {
  if (typeof name !== 'string') {
    throw new Error('Invalid Copilot provider identity')
  }
  return name
}
const tables = { providers: providerIdentity, models: modelIdentity }
type RegistryTable = keyof typeof tables

function registryDocument(text: string | null) {
  if (text?.trim()) {
    JSON.parse(text)
  }
  return parseNativeConfig(text?.trim() ? text : null)
}

const tableNames = ['providers', 'models'] as const

export function captureCopilotRegistryTables(
  text: string | null
): CopilotAppliedRegistry['originalTables'] {
  const config = registryDocument(text)
  const presence = (table: RegistryTable) => {
    const value = readField(config, [table])
    return value === undefined ? 'absent' : value === null ? 'null' : 'array'
  }
  return { providers: presence('providers'), models: presence('models') }
}

function rows(text: string | null, table: RegistryTable): RegistryRow[] {
  const value = readField(registryDocument(text), [table])
  if (value == null) {
    return []
  }
  if (!Array.isArray(value)) {
    throw new Error('Invalid Copilot registry table')
  }
  const ids = new Set<string>()
  const valid: RegistryRow[] = []
  for (const row of value) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error('Invalid Copilot registry entry')
    }
    const id = tables[table](row)
    if (ids.has(id)) {
      throw new Error('Ambiguous Copilot registry entry')
    }
    ids.add(id)
    valid.push(row)
  }
  return valid
}

export function matchesCopilotRegistry(
  text: string | null,
  registration: CopilotRegistration
): boolean {
  const providers = rows(text, 'providers')
  const models = rows(text, 'models')
  const registered = models.filter(({ provider }) => provider === registration.provider.name)
  return (
    isDeepStrictEqual(
      providers.find(({ name }) => name === registration.provider.name),
      registration.provider
    ) &&
    registered.length === registration.models.length &&
    registration.models.every((model) =>
      isDeepStrictEqual(
        registered.find(({ id }) => id === model.id),
        model
      )
    )
  )
}

export function copilotRegistryKey(text: string | null, name: string): string | undefined {
  const key = rows(text, 'providers').find((row) => row.name === name)?.apiKey
  return typeof key === 'string' ? key : undefined
}

export function planCopilotRegistry(
  path: string,
  before: string | null,
  next: CopilotRegistration | null,
  previous?: CopilotAppliedRegistry
): CopilotRegistryPlan {
  if (
    previous &&
    (!matchesCopilotRegistry(before, previous.registration) || previous.path !== path)
  ) {
    throw new Error('Copilot registry ownership changed')
  }
  let text = before?.trim() ? before : '{}\n'
  const formattingOptions = {
    insertSpaces: true,
    tabSize: 2,
    eol: text.includes('\r\n') ? '\r\n' : '\n'
  }
  const change = (path: (string | number)[], value: JsonValue | undefined, insert = false) => {
    text = applyEdits(
      text,
      modify(text, path, value, { formattingOptions, isArrayInsertion: insert })
    )
  }
  const add = (table: RegistryTable, entries: RegistryRow[]) => {
    const existing = rows(text, table)
    const identity = tables[table]
    if (entries.some((entry) => existing.some((row) => identity(row) === identity(entry)))) {
      throw new Error('Copilot registry entry already exists')
    }
    if (readField(registryDocument(text), [table]) == null) {
      change([table], entries)
    } else {
      for (const entry of entries) {
        change([table, -1], entry, true)
      }
    }
  }
  if (next) {
    if (rows(text, 'models').some(({ provider }) => provider === next.provider.name)) {
      throw new Error('Copilot registry namespace already exists')
    }
    add('providers', [next.provider])
    add('models', next.models)
  }
  const bridge = next ? text : before
  if (previous) {
    const remove = (table: RegistryTable, entries: RegistryRow[]) => {
      const identity = tables[table]
      const indices = rows(text, table).flatMap((row, index) =>
        entries.some((entry) => identity(entry) === identity(row)) ? [index] : []
      )
      for (const index of indices.toReversed()) {
        change([table, index], undefined)
      }
    }
    remove('models', previous.registration.models)
    remove('providers', [previous.registration.provider])
  }
  if (!next && previous) {
    for (const table of tableNames) {
      const presence = previous.originalTables[table]
      if (presence !== 'array' && rows(text, table).length === 0) {
        change([table], presence === 'null' ? null : undefined)
      }
    }
  }
  const removeFile = !next && previous?.created && !registryDocument(text).root.children?.length
  return { path, before, bridge, after: removeFile || (!next && !previous) ? null : text }
}

import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { parse as parseToml } from 'smol-toml'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { getTomlSections } from '../../codex/configuration/toml/config-toml-runtime-owned-sections'
import type { FieldReading } from './native-config'
import type { JsonValue, NativeField, NativeSelection } from './native-target'

export type GrokConfig = {
  kind: 'grok-toml'
  text: string | null
  document: Record<string, unknown>
}
const modelPrefix = 'monica-'
const defaultLine =
  /^(\s*(?:default|"default"|'default')\s*=\s*)(?:"(?:[^"\\]|\\.)*"|'[^']*')(?=\s*(?:#|$))/u
const tableOf = (text: string, target: string[]) =>
  getTomlSections(text).find(
    ({ table }) => table && !table.isArray && isDeepStrictEqual(table.segments, target)
  )

export function parseGrokConfig(text: string | null): GrokConfig {
  return { kind: 'grok-toml', text, document: parseToml((text ?? '').replace(/^\uFEFF/u, '')) }
}

const jsonField = lazyZodSchema(() => z.json())

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function readGrokField(config: GrokConfig, path: string[]): JsonValue | undefined {
  let value: unknown = config.document
  for (const key of path) {
    value = isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined
  }
  return value === undefined ? undefined : jsonField.parse(value)
}

function modelId(selection: NativeSelection, model: string): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([selection.providerId, selection.protocol, model]))
    .digest('hex')
  return `${modelPrefix}${digest.slice(0, 32)}`
}

export function grokModelFields(
  selection: NativeSelection,
  apiKey: string | null
): NativeField[] | null {
  const backend = {
    'openai-chat': 'chat_completions',
    'openai-responses': 'responses',
    anthropic: 'messages',
    gemini: null
  }[selection.protocol]
  if (!backend || !apiKey || !selection.models?.length) {
    return null
  }
  const url = new URL(selection.baseUrl)
  if (selection.protocol === 'anthropic' && !url.pathname.replace(/\/+$/u, '').endsWith('/v1')) {
    url.pathname = `${url.pathname.replace(/\/+$/u, '')}/v1`
  }
  return [
    { path: ['models', 'default'], value: modelId(selection, selection.model) },
    ...selection.models.map((model) => ({
      path: ['model', modelId(selection, model)],
      value: {
        model,
        name: model,
        base_url: url.href.replace(/\/$/u, ''),
        api_backend: backend,
        api_key: apiKey
      }
    }))
  ]
}

function applyDefault(text: string, value: string | undefined): string {
  const section = tableOf(text, ['models'])
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  if (!section) {
    return value === undefined
      ? text
      : append(text, `[models]${eol}default = ${JSON.stringify(value)}${eol}`, eol)
  }
  const lines = text.split('\n')
  const span = section.body.split('\n').length
  for (let index = section.start + 1; index < section.start + span; index++) {
    const line = lines[index].replace(/\r$/u, '')
    const assignment = defaultLine.exec(line)
    if (!assignment) {
      continue
    }
    const ending = lines[index].endsWith('\r') ? '\r' : ''
    const suffix = line.slice(assignment[0].length)
    if (value !== undefined) {
      lines[index] = `${assignment[1]}${JSON.stringify(value)}${suffix}${ending}`
    } else if (suffix.trim()) {
      lines[index] = `${suffix.trimStart()}${ending}`
    } else {
      lines.splice(index, 1)
    }
    return lines.join('\n')
  }
  if (value !== undefined) {
    lines.splice(
      section.start + 1,
      0,
      `default = ${JSON.stringify(value)}${eol === '\r\n' ? '\r' : ''}`
    )
  }
  return lines.join('\n')
}

function append(text: string, block: string, eol: string): string {
  const separator = !text || text.endsWith(eol) ? '' : eol
  return `${text}${separator}${block}`
}

function applyModel(text: string, id: string, value: JsonValue | undefined): string {
  const section = tableOf(text, ['model', id])
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const trivia =
    section?.body
      .split(/\r?\n/u)
      .slice(1)
      .filter((line) => /^\s*(?:#|$)/u.test(line)) ?? []
  const block =
    value && typeof value === 'object' && !Array.isArray(value)
      ? [
          `[model.${JSON.stringify(id)}]`,
          ...trivia,
          ...Object.entries(value).map(([key, entry]) => `${key} = ${JSON.stringify(entry)}`)
        ].join(eol)
      : trivia.join(eol)
  if (!section) {
    return block ? append(text, block + eol, eol) : text
  }
  const lines = text.split('\n')
  const count = section.body.split('\n').length
  const replacement = block ? (block + (eol === '\r\n' ? '\r' : '')).split('\n') : []
  lines.splice(section.start, count, ...replacement)
  return lines.join('\n')
}

export function renderGrokConfig(
  config: GrokConfig,
  edits: FieldReading[],
  missingParents: string[][],
  mayRemoveFile: boolean
): string | null {
  const expected = structuredClone(config.document)
  let text = config.text ?? ''
  for (const { path, value } of edits) {
    const [parent, key] = path
    if (path.length !== 2 || (parent !== 'models' && parent !== 'model')) {
      throw new Error('Unrecognized Grok field')
    }
    const model = parent === 'model'
    if (model ? !/^monica-[a-f0-9]{32}$/u.test(key) : key !== 'default') {
      throw new Error('Unrecognized Grok field')
    }
    if (isDeepStrictEqual(readGrokField(config, path), value)) {
      continue
    }
    if (!model && value !== undefined && typeof value !== 'string') {
      throw new Error('Grok default must be a model ID')
    }
    text = model
      ? applyModel(text, key, value)
      : applyDefault(text, typeof value === 'string' ? value : undefined)
    const group = (expected[parent] ??= {})
    if (!isRecord(group)) {
      throw new Error('Grok model settings must be a table')
    }
    if (value === undefined) {
      delete group[key]
    } else {
      group[key] = value
    }
  }
  for (const [parent, ...rest] of missingParents) {
    const group = expected[parent]
    if (!rest.length && isRecord(group) && !Object.keys(group).length) {
      const section = tableOf(text, [parent])
      if (section && section.body.split(/\r?\n/u).length === 1) {
        const lines = text.split('\n')
        lines.splice(section.start, 1)
        text = lines.join('\n')
      }
      delete expected[parent]
    }
  }
  if (!isDeepStrictEqual(structuredClone(parseGrokConfig(text).document), expected)) {
    throw new Error('Unsupported Grok config layout')
  }
  return mayRemoveFile && !text.trim() ? null : text
}

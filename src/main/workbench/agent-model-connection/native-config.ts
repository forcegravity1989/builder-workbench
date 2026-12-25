import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { dirname, isAbsolute, resolve } from 'node:path'
import {
  applyEdits,
  createScanner,
  findNodeAtLocation,
  getNodeValue,
  modify,
  parseTree,
  type Node,
  type ParseError
} from 'jsonc-parser'
import {
  readDshProfileField,
  renderDshProfileConfig,
  type DshProfileConfig
} from './dsh-profile-config'
import { renderGrokConfig, readGrokField, type GrokConfig } from './grok-config'
import type { JsonValue, NativeField } from './native-target'

export type FieldReading = { path: string[]; value?: JsonValue }
export type ManagedField = { path: string[]; before?: JsonValue; after?: JsonValue }
type JsoncConfig = { kind: 'jsonc'; text: string | null; root: Node }
export type NativeConfig = JsoncConfig | DshProfileConfig | GrokConfig

export const MAX_NATIVE_CONFIG_BYTES = 2 * 1024 * 1024
const RESTRICTED_PATH_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function assertUniqueKeys(node: Node): void {
  if (node.type === 'object') {
    const seen = new Set<string>()
    for (const property of node.children ?? []) {
      const name = String(property.children?.[0]?.value)
      if (seen.has(name) || RESTRICTED_PATH_KEYS.has(name)) {
        throw new Error('Ambiguous native configuration')
      }
      seen.add(name)
    }
  }
  node.children?.forEach(assertUniqueKeys)
}

export function parseNativeConfig(text: string | null): JsoncConfig {
  const errors: ParseError[] = []
  const root = parseTree((text ?? '{}').replace(/^\uFEFF/u, ' '), errors, {
    allowTrailingComma: true
  })
  if (root?.type !== 'object' || errors.length) {
    throw new Error('Unreadable native configuration')
  }
  assertUniqueKeys(root)
  return { kind: 'jsonc', text, root }
}

export function readField(config: NativeConfig, path: string[]): JsonValue | undefined {
  if (config.kind === 'dsh-profile') {
    return readDshProfileField(config, path)
  }
  if (config.kind === 'grok-toml') {
    return readGrokField(config, path)
  }
  const node = findNodeAtLocation(config.root, path)
  // The parser builds null-prototype objects; normalize them to the journal's JSON representation.
  return node ? (structuredClone(getNodeValue(node)) as JsonValue) : undefined
}

export function sameValue(left: JsonValue | undefined, right: JsonValue | undefined): boolean {
  return isDeepStrictEqual(left, right)
}

export function changedFields(config: NativeConfig, fields: FieldReading[]): string[] {
  return fields
    .filter(({ path, value }) => !sameValue(readField(config, path), value))
    .map(({ path }) => path.join('.'))
}

export function captureChanges(
  config: NativeConfig,
  patches: NativeField[],
  previous: ManagedField[],
  previousParents: string[][]
): { fields: ManagedField[]; missingParents: string[][] } {
  const parents = new Map(previousParents.map((path) => [JSON.stringify(path), path]))
  const fields = patches.map(({ path, value }) => {
    for (let length = 1; length < path.length; length++) {
      const parent = path.slice(0, length)
      const current = readField(config, parent)
      if (
        current !== undefined &&
        (current === null || typeof current !== 'object' || Array.isArray(current))
      ) {
        throw new Error('Native configuration field is not an object')
      }
      if (current === undefined) {
        parents.set(JSON.stringify(parent), parent)
      }
    }
    const owned = previous.find((entry) => isDeepStrictEqual(entry.path, path))
    const before = owned ? owned.before : readField(config, path)
    return { path, before, after: value }
  })
  return { fields, missingParents: [...parents.values()] }
}

function removeProperty(text: string, value: Node): string {
  const property = value.parent
  const members = property?.parent?.children
  if (!property || property.type !== 'property' || !members) {
    throw new Error('Expected a native configuration property')
  }
  const scanner = createScanner(text, true)
  const commaAfter = (offset: number): number | undefined => {
    scanner.setPosition(offset)
    scanner.scan()
    const token = scanner.getTokenOffset()
    return text[token] === ',' ? token : undefined
  }
  const end = property.offset + property.length
  const previous = members[members.indexOf(property) - 1]
  const comma = commaAfter(end) ?? (previous && commaAfter(previous.offset + previous.length))
  // jsonc-parser's formatted deletion consumes adjacent comments. Remove only the property and
  // its separator so comments about the surrounding settings survive restoring an absent field.
  return applyEdits(text, [
    { offset: property.offset, length: property.length, content: '' },
    ...(comma === undefined ? [] : [{ offset: comma, length: 1, content: '' }])
  ])
}

export function renderConfig(
  config: NativeConfig,
  edits: FieldReading[],
  missingParents: string[][],
  mayRemoveFile: boolean,
  orderClaudeFields = false
): string | null {
  if (config.kind === 'dsh-profile') {
    return renderDshProfileConfig(config, edits, missingParents, mayRemoveFile)
  }
  if (config.kind === 'grok-toml') {
    return renderGrokConfig(config, edits, missingParents, mayRemoveFile)
  }
  let text = config.text ?? '{}\n'
  const formattingOptions = {
    insertSpaces: true,
    tabSize: 2,
    eol: text.includes('\r\n') ? '\r\n' : '\n'
  }
  const update = (path: string[], value?: JsonValue): void => {
    const parsed = parseNativeConfig(text)
    const current = findNodeAtLocation(parsed.root, path)
    const key = orderClaudeFields && path.length === 1 ? path[0] : undefined
    const fable =
      orderClaudeFields &&
      path.length === 2 &&
      path[0] === 'env' &&
      path[1] === 'ANTHROPIC_DEFAULT_FABLE_MODEL'
    const anchor = fable
      ? 'ANTHROPIC_DEFAULT_OPUS_MODEL'
      : key === 'advisorModel' || key === 'modelPicker'
        ? 'model'
        : undefined
    const members = (current?.parent?.parent?.children ?? []).map((item) =>
      String(item.children?.[0]?.value)
    )
    const move =
      (key === 'advisorModel' || fable) &&
      current &&
      value !== undefined &&
      anchor !== undefined &&
      members.includes(anchor) &&
      members.indexOf(path.at(-1)!) !== members.indexOf(anchor) + 1
    if (!move && sameValue(readField(parsed, path), value)) {
      return
    }
    if (value === undefined && current) {
      text = removeProperty(text, current)
      return
    }
    if (move) {
      text = removeProperty(text, current)
    }
    const getInsertionIndex = anchor
      ? (keys: string[]) => {
          const predecessor =
            key === 'modelPicker' && keys.includes('advisorModel') ? 'advisorModel' : anchor
          const index = keys.indexOf(predecessor)
          return index === -1 ? keys.length : index + 1
        }
      : undefined
    text = applyEdits(text, modify(text, path, value, { formattingOptions, getInsertionIndex }))
  }
  for (const { path, value } of edits) {
    update(path, value)
  }
  for (const path of [...missingParents].sort((a, b) => b.length - a.length)) {
    const node = findNodeAtLocation(parseNativeConfig(text).root, path)
    if (
      node?.type === 'object' &&
      /^\{\s*\}$/u.test(text.slice(node.offset, node.offset + node.length))
    ) {
      update(path)
    }
  }
  return mayRemoveFile && /^\s*\{\s*\}\s*$/u.test(text) ? null : text
}

export async function canonicalNativePath(path: string): Promise<string> {
  if (!isAbsolute(path)) {
    throw new Error('Native path must be absolute')
  }
  try {
    return await realpath(path)
  } catch (error) {
    if (!isAbsent(error)) {
      throw error
    }
    const parent = dirname(path)
    if (parent === path) {
      throw error
    }
    const canonicalParent = await canonicalNativePath(parent)
    return resolve(canonicalParent, path.slice(parent.length).replace(/^[\\/]+/u, ''))
  }
}

export async function readPrivateRegularFile(path: string): Promise<string | null> {
  try {
    const stat = await lstat(path)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_NATIVE_CONFIG_BYTES) {
      throw new Error('Unsupported file at native configuration path')
    }
    const bytes = await readFile(path)
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch (error) {
    if (isAbsent(error)) {
      return null
    }
    throw error
  }
}

export function isAbsent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

export function credentialDigest(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

import { isDeepStrictEqual } from 'node:util'
import { isAlias, isMap, isNode, isScalar, isSeq, parseDocument, visit } from 'yaml'
import type { Document, YAMLMap, YAMLSeq } from 'yaml'
import { DSH_HOOK_EXECUTOR_PACKAGE } from '../../dsh/dsh-hook-packages'
import type { FieldReading } from './native-config'
import type { JsonValue } from './native-target'

export type DshProfileConfig = {
  kind: 'dsh-profile'
  text: string | null
  document: Document
  rows: YAMLSeq
}

const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype', '<<'])

function managedHooksInsert(row: YAMLMap): YAMLMap | undefined {
  const insert = row.get('insert', true)
  const inserted = isSeq(insert) && insert.items[0]
  if (
    row.items.length !== 1 ||
    !isSeq(insert) ||
    insert.items.length !== 1 ||
    !isMap(inserted) ||
    inserted.items.length !== 3 ||
    inserted.get('id') !== 'orca-agent-hooks' ||
    inserted.get('name') !== DSH_HOOK_EXECUTOR_PACKAGE
  ) {
    return undefined
  }
  const config = inserted.get('config', true)
  return isMap(config) && config.items.length === 1 && typeof config.get('configPath') === 'string'
    ? inserted
    : undefined
}

function rowMap(row: unknown): YAMLMap | undefined {
  if (isMap(row)) {
    if (row.has('id')) {
      // Combined selectors and mutation directives may change an entirely different row.
      return row.items.every(({ key }) => {
        const name = isScalar(key) ? key.value : key
        return name === 'id' || name === 'config'
      })
        ? row
        : undefined
    }
    return managedHooksInsert(row)
  }
  return undefined
}

export function parseDshProfileConfig(text: string | null): DshProfileConfig {
  const document = parseDocument(text ?? '[]\n', { prettyErrors: false })
  if (document.errors.length || document.warnings.length || !isSeq(document.contents)) {
    throw new Error('Unreadable Harness profile patch')
  }
  // Cordis can interpret tags and selectors. Never evaluate them while inspecting a preview.
  visit(document, {
    Node(_key, node) {
      if (
        isAlias(node) ||
        (isNode(node) && (node.tag || node.anchor)) ||
        (isScalar(node) && typeof node.value === 'number' && !Number.isFinite(node.value))
      ) {
        throw new Error('Unsupported Harness profile patch directive')
      }
    },
    Pair(_key, pair) {
      if (
        !isScalar(pair.key) ||
        typeof pair.key.value !== 'string' ||
        unsafeKeys.has(pair.key.value)
      ) {
        throw new Error('Ambiguous Harness profile patch key')
      }
    }
  })
  const ids = new Set<string>()
  for (const row of document.contents.items) {
    const id = rowMap(row)?.get('id')
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/u.test(id) || ids.has(id)) {
      throw new Error('Unsupported Harness profile patch selector')
    }
    ids.add(id)
  }
  return { kind: 'dsh-profile', text, document, rows: document.contents }
}

function findRow(config: DshProfileConfig, id: string): YAMLMap | undefined {
  for (const row of config.rows.items) {
    const map = rowMap(row)
    if (map?.get('id') === id) {
      return map
    }
  }
  return undefined
}

export function dshProfileRowIds({ rows }: DshProfileConfig): string[] {
  return rows.items.flatMap((row) => {
    const id = rowMap(row)?.get('id')
    return typeof id === 'string' ? [id] : []
  })
}

export function readDshProfileField(
  config: DshProfileConfig,
  [id, ...keys]: string[]
): JsonValue | undefined {
  let node: unknown = findRow(config, id)
  for (const key of keys) {
    node = isMap(node) ? node.get(key, true) : undefined
  }
  if (!isNode(node)) {
    return undefined
  }
  return node.toJSON() as JsonValue
}

function update(config: DshProfileConfig, [id, ...keys]: string[], value?: JsonValue): void {
  let row = findRow(config, id)
  if (!keys.length) {
    if (value !== undefined) {
      throw new Error('Cannot replace an entire Harness plugin row')
    }
    if (row) {
      config.rows.items.splice(config.rows.items.indexOf(row), 1)
    }
    return
  }
  if (!row) {
    if (value === undefined) {
      return
    }
    row = config.document.createNode({ id })
    config.rows.add(row)
  }
  if (value === undefined) {
    row.deleteIn(keys)
  } else {
    row.setIn(keys, config.document.createNode(value))
  }
}

function canPrune(config: DshProfileConfig, [id, ...keys]: string[]): boolean {
  let node: unknown = findRow(config, id)
  for (const key of keys) {
    node = isMap(node) ? node.get(key, true) : undefined
  }
  if (!isMap(node) || node.comment || node.commentBefore) {
    return false
  }
  if (keys.length) {
    return node.items.length === 0
  }
  const key = node.get('id', true)
  return node.items.length === 1 && isScalar(key) && !key.comment && !key.commentBefore
}

export function renderDshProfileConfig(
  original: DshProfileConfig,
  edits: FieldReading[],
  missingParents: string[][],
  mayRemoveFile: boolean
): string | null {
  const config = parseDshProfileConfig(original.text)
  let changed = false
  for (const { path, value } of edits) {
    if (!isDeepStrictEqual(readDshProfileField(config, path), value)) {
      update(config, path, value)
      changed = true
    }
  }
  for (const path of [...missingParents].sort((a, b) => b.length - a.length)) {
    if (canPrune(config, path)) {
      update(config, path)
      changed = true
    }
  }
  if (!changed) {
    return original.text
  }
  const text = config.document.toString({ lineWidth: 0 })
  if (mayRemoveFile && /^\s*\[\]\s*$/u.test(text)) {
    return null
  }
  const normalized = original.text?.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text
  const reparsed = parseDshProfileConfig(normalized)
  if (
    edits.some(({ path, value }) => !isDeepStrictEqual(readDshProfileField(reparsed, path), value))
  ) {
    throw new Error('Harness profile patch did not round-trip')
  }
  return normalized
}

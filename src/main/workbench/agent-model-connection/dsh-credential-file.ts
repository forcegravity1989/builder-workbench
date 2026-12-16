import { constants } from 'node:fs'
import { link, lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { isMap, isScalar, parseDocument } from 'yaml'
import type { Pair, YAMLMap } from 'yaml'
import {
  assertPrivateWindowsCredentialDirectory,
  readPrivateWindowsCredentialFile
} from '../../../shared/secure-storage/windows-credential-file-io'
import { credentialDigest, isAbsent, MAX_NATIVE_CONFIG_BYTES } from './native-config'
import { hasCanonicalPath, removePrivateStage, writePrivateStage } from './native-credential'

const REF_NAME = /^[A-Za-z_][A-Za-z_0-9]*$/u
const RECORD_KEY = /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/u
const MANAGED_REF = /^MONICA_MODEL_[A-F0-9]{32}$/u
const PRIVATE_MODE = 0o600

type Store = {
  root: YAMLMap | null
  rootNull: [number, number, number] | undefined
  refs: YAMLMap | null
  refsNull: [number, number, number] | undefined
  fields: Map<unknown, unknown>
  values: Map<string, string>
}

function validRefs(value: unknown): value is Map<string, string> {
  return (
    value instanceof Map &&
    [...value].every(
      ([name, key]) =>
        typeof name === 'string' && REF_NAME.test(name) && typeof key === 'string' && key.length > 0
    )
  )
}

function isJsonPayload(value: unknown, seen = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return true
  }
  if (typeof value === 'number') {
    return Number.isFinite(value)
  }
  if ((!Array.isArray(value) && !(value instanceof Map)) || seen.has(value)) {
    return false
  }
  seen.add(value)
  const valid = Array.isArray(value)
    ? value.every((child) => isJsonPayload(child, seen))
    : [...value].every(([key, child]) => typeof key === 'string' && isJsonPayload(child, seen))
  seen.delete(value)
  return valid
}

function validRecords(section: unknown): boolean {
  // The installed native parser rejects the entire document if any record is invalid.
  return (
    section instanceof Map &&
    [...section].every(([key, record]) => {
      if (typeof key !== 'string' || !RECORD_KEY.test(key) || !(record instanceof Map)) {
        return false
      }
      if (record.get('kind') === 'grant') {
        return record.size === 2 && isJsonPayload(record.get('payload'))
      }
      const apiKey: unknown = record.get('key')
      return (
        record.get('kind') === 'api-key' &&
        [...record.keys()].every(
          (field) => field === 'kind' || field === 'key' || field === 'env'
        ) &&
        (!record.has('key') || (typeof apiKey === 'string' && apiKey.length > 0)) &&
        (!record.has('env') || validRefs(record.get('env')))
      )
    })
  )
}

function parseStore(source: string): Store {
  try {
    const doc = parseDocument(source, {
      keepSourceTokens: true,
      prettyErrors: false,
      logLevel: 'silent'
    })
    const root = isMap(doc.contents) ? doc.contents : null
    const rootNull =
      isScalar(doc.contents) && doc.contents.value === null
        ? (doc.contents.range ?? undefined)
        : undefined
    if (doc.errors.length || doc.warnings.length || (doc.contents && !root && !rootNull)) {
      throw new Error('Invalid credentials document')
    }
    const fields: unknown = doc.toJS({ mapAsMap: true }) ?? new Map()
    if (!(fields instanceof Map)) {
      throw new Error('Invalid credentials document')
    }
    const refs = root?.get('refs', true)
    const values: unknown = fields.get('refs') ?? new Map()
    const records: unknown = fields.get('records') ?? new Map()
    if (
      (fields.size > 0 && fields.get('version') !== 1) ||
      !validRefs(values) ||
      !validRecords(records)
    ) {
      throw new Error('Invalid credentials document fields')
    }
    return {
      root,
      rootNull,
      refs: isMap(refs) ? refs : null,
      refsNull: isScalar(refs) && refs.value === null ? (refs.range ?? undefined) : undefined,
      fields,
      values
    }
  } catch {
    // YAML errors can quote the source, including fields unrelated to the requested ref.
    throw new Error('Unreadable Harness credential store')
  }
}

function edit(source: string, from: number, to: number, text: string): string {
  return source.slice(0, from) + text + source.slice(to)
}

function quoted(value: string): string {
  return JSON.stringify(value).replace(
    /[\u007f-\u009f\u2028\u2029]/gu,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
  )
}

function addToMapping(source: string, map: YAMLMap, entry: string, newline: string): string {
  const token = map.srcToken
  if (token?.type === 'flow-collection') {
    const at = token.start.offset + 1
    return edit(source, at, at, entry + (map.items.length ? ',' : ''))
  }
  if (token?.type !== 'block-map' || !map.range) {
    throw new Error('Unsupported Harness credential mapping')
  }
  const at = map.range[1]
  const prefix = source[at - 1] === '\n' ? '' : newline
  return edit(source, at, at, `${prefix}${' '.repeat(token.indent)}${entry}${newline}`)
}

function fillNull(source: string, [start, end]: [number, number, number], entry: string): string {
  const prefix = source[start - 1] === ':' || source.slice(start - 3, start) === '---' ? ' ' : ''
  return edit(source, start, end, prefix + entry + (source[end] === '#' ? ' ' : ''))
}

function replaceEntry(source: string, refs: YAMLMap, pair: Pair, value: string | null): string {
  const token = pair.srcToken
  const key = pair.key
  const old = pair.value
  if (
    !token ||
    !isScalar(key) ||
    !key.range ||
    key.anchor ||
    key.tag ||
    !isScalar(old) ||
    !old.range ||
    old.anchor ||
    old.tag
  ) {
    throw new Error('Unsupported layout for the managed Harness credential')
  }
  const [start, end] = old.range
  const blockProps = old.srcToken?.type === 'block-scalar' ? old.srcToken.props : []
  const blockTail = blockProps
    .slice(1)
    .map((part) => ('source' in part ? part.source : ''))
    .join('')
  if (value !== null) {
    return edit(source, start, end, quoted(value) + blockTail)
  }

  const index = refs.items.indexOf(pair)
  const map = refs.srcToken
  const explicit = token.start.find((part) => part.type === 'explicit-key-ind')
  const from = explicit?.offset ?? key.range[0]
  // An empty block mapping has no spelling; keep a mapping rather than writing a null section.
  const empty = map?.type === 'block-map' && refs.items.length === 1 ? '{}' : ''
  const comments = [...(token.sep ?? []), ...blockProps].flatMap((part) =>
    part.type === 'comment' && 'source' in part ? [part.source] : []
  )
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const indent = ' '.repeat(map && 'indent' in map ? map.indent : 0)
  const kept = comments.length ? `${empty ? ' ' : ''}${comments.join(newline + indent)}` : ''
  const replacement = empty + kept + (blockTail.endsWith('\n') ? newline : '')
  if (map?.type === 'flow-collection') {
    const nextComma = map.items[index + 1]?.start.find((part) => part.type === 'comma')
    const comma = nextComma ?? token.start.find((part) => part.type === 'comma')
    if (comma && comma.offset >= end) {
      source = edit(source, comma.offset, comma.offset + 1, '')
      return edit(source, from, end, replacement)
    }
    const without = edit(source, from, end, replacement)
    return comma ? edit(without, comma.offset, comma.offset + 1, '') : without
  }
  if (!replacement) {
    const lineStart = source.lastIndexOf('\n', from - 1) + 1
    const lineBreak = /^[ \t]*(?:\r?\n|$)/u.exec(source.slice(end))
    if (lineBreak && /^ *$/u.test(source.slice(lineStart, from))) {
      return edit(source, lineStart, end + lineBreak[0].length, '')
    }
  }
  return edit(source, from, end, replacement)
}

function unrelatedValues({ fields, values }: Store, ref: string): unknown {
  const otherFields = new Map(fields)
  const otherRefs = new Map(values)
  otherFields.delete('refs')
  otherFields.delete('version')
  otherRefs.delete(ref)
  return [otherFields, otherRefs]
}

function renderRef(source: string, store: Store, ref: string, value: string | null): string {
  const { root, refs, refsNull, rootNull } = store
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const pair = refs?.items.find(({ key }) => isScalar(key) && key.value === ref)
  const entry = `${quoted(ref)}: ${quoted(value ?? '')}`
  let contents: string
  if (refs && pair) {
    contents = replaceEntry(source, refs, pair, value)
  } else if (value === null || store.values.has(ref)) {
    // A reference fed by a YAML alias/merge is not a field we can replace or remove in place.
    throw new Error('Unsupported layout for the managed Harness credential')
  } else if (refs) {
    contents = addToMapping(source, refs, entry, newline)
  } else if (refsNull) {
    contents = fillNull(source, refsNull, `{${entry}}`)
  } else if (store.fields.has('refs')) {
    throw new Error('Unsupported Harness credential mapping')
  } else if (root) {
    const withVersion = store.fields.size === 0 ? 'version: 1, ' : ''
    contents = addToMapping(source, root, `${withVersion}refs: {${entry}}`, newline)
  } else if (rootNull) {
    contents = fillNull(source, rootNull, `{version: 1, refs: {${entry}}}`)
  } else {
    const prefix = !source || source === '\uFEFF' || source.endsWith('\n') ? '' : newline
    contents = `${source}${prefix}version: 1${newline}refs:${newline}  ${entry}${newline}`
  }

  if (Buffer.byteLength(contents) > MAX_NATIVE_CONFIG_BYTES) {
    throw new Error('Harness credential store is too large')
  }
  const updated = parseStore(contents)
  if (
    (updated.values.get(ref) ?? null) !== value ||
    !isDeepStrictEqual(unrelatedValues(store, ref), unrelatedValues(updated, ref))
  ) {
    throw new Error('Harness credential edit did not round-trip')
  }
  return contents
}

function fileInfo(path: string) {
  return lstat(path, { bigint: true }).catch((error: unknown) => {
    if (isAbsent(error)) {
      return null
    }
    throw error
  })
}

function sameFile(file: Awaited<ReturnType<typeof fileInfo>>, other: typeof file): boolean {
  return !!file && !!other && file.ino !== 0n && file.ino === other.ino && file.dev === other.dev
}

async function readFileText(
  path: string,
  limit: number,
  privateStore: boolean
): Promise<string | null> {
  const info = await fileInfo(path)
  if (!info) {
    return null
  }
  if (
    !info.isFile() ||
    info.nlink !== 1n ||
    info.size > limit ||
    (privateStore && process.platform !== 'win32' && (info.mode & 0o077n) !== 0n)
  ) {
    throw new Error('Unsupported Harness credential file')
  }
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  if (privateStore && process.platform === 'win32') {
    const bytes = await readPrivateWindowsCredentialFile(path, limit)
    const current = await fileInfo(path)
    if (!sameFile(info, current) || current?.ctimeNs !== info.ctimeNs || !bytes) {
      throw new Error('Harness credential file changed during read')
    }
    return decoder.decode(bytes)
  }
  const flags =
    process.platform === 'win32'
      ? constants.O_RDONLY
      : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  const handle = await open(path, flags)
  try {
    const opened = await handle.stat({ bigint: true })
    if (!sameFile(info, opened) || opened.ctimeNs !== info.ctimeNs) {
      throw new Error('Harness credential file changed during read')
    }
    const bytes = Buffer.alloc(Number(info.size) + 1)
    let length = 0
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length)
      if (!bytesRead) {
        break
      }
      length += bytesRead
    }
    const current = await fileInfo(path)
    if (
      !sameFile(info, current) ||
      current?.ctimeNs !== info.ctimeNs ||
      length !== Number(info.size)
    ) {
      throw new Error('Harness credential file changed during read')
    }
    return decoder.decode(bytes.subarray(0, length))
  } finally {
    await handle.close()
  }
}

async function readStore(path: string): Promise<string | null> {
  if (!(await hasCanonicalPath(path))) {
    throw new Error('Unresolved Harness credential path')
  }
  const directory = dirname(path)
  if (process.platform === 'win32' && (await fileInfo(directory))) {
    // DSH's own future writes inherit the directory's ACL instead of preserving the replaced file's.
    await assertPrivateWindowsCredentialDirectory(directory)
  }
  return readFileText(path, MAX_NATIVE_CONFIG_BYTES, true)
}

async function createPidFile(path: string): Promise<void> {
  const handle = await open(path, 'wx', PRIVATE_MODE)
  try {
    await handle.writeFile(`${process.pid}\n`).finally(() => handle.close())
  } catch (error) {
    await removeIfPresent(path)
    throw error
  }
}

function removeIfPresent(path: string): Promise<void> {
  return unlink(path).catch((error: unknown) => {
    if (!isAbsent(error)) {
      throw error
    }
  })
}

function holderExited(record: string): boolean {
  const pid = Number(/^\d{1,10}\n$/u.test(record) ? record : 0)
  if (pid === 0 || pid > 2_147_483_647 || pid === process.pid) {
    return false
  }
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
  }
}

function readLockRecord(path: string): Promise<string | null> {
  return readFileText(path, 32, false).catch(() => null)
}

async function takeOverExitedLock(path: string): Promise<boolean> {
  const record = await readLockRecord(path)
  if (record === null || !holderExited(record)) {
    return false
  }
  // DSH and Monica must contend on the same claim before removing a departed holder's lock.
  const claim = `${path}.takeover-${credentialDigest(record).slice(0, 16)}`
  try {
    await createPidFile(claim)
  } catch (error) {
    if (await fileInfo(claim)) {
      return false
    }
    throw error
  }
  try {
    if ((await readLockRecord(path)) !== record || !holderExited(record)) {
      return false
    }
    await removeIfPresent(path)
    return true
  } finally {
    await removeIfPresent(claim)
  }
}

async function withWriterLock<T>(path: string, busy: T, run: () => Promise<T>): Promise<T> {
  if (!(await hasCanonicalPath(path))) {
    throw new Error('Unresolved Harness credential path')
  }
  const lock = `${path}.lock`
  const deadline = Date.now() + 2000
  let retriedPermission = false
  for (let wait = 20; ; wait = Math.min(wait * 2, 200)) {
    try {
      await createPidFile(lock)
      break
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EEXIST' || (code === 'EPERM' && (await fileInfo(lock)))) {
        if (await takeOverExitedLock(lock)) {
          continue
        }
      } else if (process.platform === 'win32' && code === 'EPERM' && !retriedPermission) {
        retriedPermission = true
        continue
      } else {
        throw error
      }
      if (Date.now() >= deadline) {
        return busy
      }
      await delay(wait)
    }
  }
  try {
    return await run()
  } finally {
    await removeIfPresent(lock)
  }
}

function stagePath(path: string, ref: string): string {
  if (!MANAGED_REF.test(ref)) {
    throw new Error('Not a Monica-managed Harness credential reference')
  }
  return `${path}.orca-dsh-ref-${credentialDigest(ref).slice(0, 24)}.staged`
}

async function removeAbandonedStage(stage: string): Promise<void> {
  const staged = await fileInfo(stage)
  if (staged) {
    if (!staged.isFile() || staged.size > MAX_NATIVE_CONFIG_BYTES) {
      throw new Error('Unsupported Harness credential recovery file')
    }
    await removePrivateStage(stage)
  }
}

export async function readDshCredentialRef(path: string, ref: string): Promise<string | null> {
  if (!REF_NAME.test(ref)) {
    throw new Error('Invalid Harness credential reference')
  }
  return parseStore((await readStore(path)) ?? '').values.get(ref) ?? null
}

export async function recoverDshCredentialRef(path: string, ref: string): Promise<void> {
  const stage = stagePath(path, ref)
  if (!(await hasCanonicalPath(path))) {
    throw new Error('Unresolved Harness credential path')
  }
  if (!(await fileInfo(dirname(path)))) {
    return
  }
  const recovered = await withWriterLock(path, false, async () => {
    await removeAbandonedStage(stage)
    return true
  })
  if (!recovered) {
    throw new Error('Harness credential store is locked')
  }
}

export async function publishDshCredentialRef(
  path: string,
  ref: string,
  expected: string | null,
  value: string | null
): Promise<boolean> {
  const stage = stagePath(path, ref)
  if (value === '') {
    throw new Error('Harness credentials must be non-empty')
  }
  const directory = dirname(path)
  if (!(await hasCanonicalPath(path))) {
    throw new Error('Unresolved Harness credential path')
  }
  if (value !== null) {
    await mkdir(directory, { recursive: true, mode: 0o700 })
  } else if (!(await fileInfo(directory))) {
    return expected === null
  }
  return withWriterLock(path, false, async () => {
    await removeAbandonedStage(stage)
    const source = await readStore(path)
    const store = parseStore(source ?? '')
    if ((store.values.get(ref) ?? null) !== expected) {
      return false
    }
    if (value === expected) {
      return true
    }
    const contents = renderRef(source ?? '', store, ref, value)
    const privateStage = await writePrivateStage(stage, contents)
    try {
      const staged = await fileInfo(stage)
      if (
        !privateStage ||
        !staged?.isFile() ||
        staged.nlink !== 1n ||
        (process.platform !== 'win32' && (staged.mode & 0o777n) !== 0o600n) ||
        (await readStore(path)) !== source
      ) {
        return false
      }
      // DSH reads without taking the writer lock. Never move an existing store away
      // before publishing, even temporarily: a native restart could observe no keys.
      await (source === null ? link(stage, path) : rename(stage, path))
    } finally {
      await removePrivateStage(stage)
    }
    return (await readStore(path)) === contents
  })
}

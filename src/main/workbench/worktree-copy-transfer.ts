import { WORKTREE_COPY_CHUNK_BYTES } from '../../shared/rpc-contract/workspaces/worktree-copy-params'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { mkdtemp, open, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentSessionContinuationSource } from '../../shared/agent-session/conversation-context/agent-session-continuation'
import type { CreateWorktreeResult } from '../../shared/worktree/create-types'
import type { RpcContext } from '../runtime/rpc/core'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'

const leaseMs = 20 * 60 * 1000
const leases = new Map<string, CopyLease>()

type CopyLease = {
  caller: string
  directory: string
  file: string
  kind: 'export' | 'import'
  length: number
  offset: number
  busy: boolean
  completed?: CreateWorktreeResult & { conversation?: AgentSessionContinuationSource }
  source?: string
  timer?: ReturnType<typeof setTimeout>
}

function callerKey(context: RpcContext): string {
  return context.authenticatedCallerFingerprint ?? context.pairedDeviceId ?? 'local'
}

type CopyReceipt = {
  worktreeId: string
  conversation?: AgentSessionContinuationSource
}

let lastReceiptSweep = 0
const receiptLifetimeMs = 7 * 24 * 60 * 60 * 1000

function copyReceiptDirectory(): string {
  return join(getProfileUserDataPath(), 'worktree-copy-receipts')
}

function receiptPath(context: RpcContext, id: string): string {
  return join(
    copyReceiptDirectory(),
    `${createHash('sha256').update(callerKey(context)).update('\0').update(id).digest('hex')}.json`
  )
}

export async function readCopyReceipt(
  context: RpcContext,
  id: string
): Promise<CopyReceipt | null> {
  try {
    return JSON.parse(await readFile(receiptPath(context, id), 'utf8')) as CopyReceipt
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

export function writeCopyReceipt(context: RpcContext, id: string, receipt: CopyReceipt): void {
  const directory = copyReceiptDirectory()
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = receiptPath(context, id)
  const staging = `${file}.pending`
  writeFileSync(staging, JSON.stringify(receipt), { mode: 0o600 })
  renameSync(staging, file)
  if (Date.now() - lastReceiptSweep > 60 * 60 * 1000) {
    lastReceiptSweep = Date.now()
    void sweepReceipts(directory).catch(() => {})
  }
}

async function sweepReceipts(directory: string): Promise<void> {
  const files = await readdir(directory)
  for (const name of files) {
    if (!/^[0-9a-f]{64}\.json(\.pending)?$/.test(name)) {
      continue
    }
    const file = join(directory, name)
    const details = await stat(file).catch(() => null)
    if (details && Date.now() - details.mtimeMs > receiptLifetimeMs) {
      await rm(file, { force: true })
    }
  }
}

export async function createCopyLease(
  context: RpcContext,
  kind: CopyLease['kind'],
  length = 0,
  source?: string
): Promise<{ id: string; lease: CopyLease }> {
  const caller = callerKey(context)
  if ([...leases.values()].filter((lease) => lease.caller === caller).length >= 4) {
    throw new Error('该设备有多个正在传输的工作树副本。请稍后重试。')
  }
  const id = randomUUID()
  const directory = await mkdtemp(join(tmpdir(), 'monica-worktree-copy-'))
  const lease: CopyLease = {
    caller,
    directory,
    file: join(directory, 'worktree.tar'),
    kind,
    length,
    source,
    offset: 0,
    busy: true
  }
  leases.set(id, lease)
  return { id, lease }
}

export function getCopyLease(
  context: RpcContext,
  id: string,
  kind: CopyLease['kind'],
  source?: string
): CopyLease {
  const lease = leases.get(id)
  if (
    !lease ||
    lease.kind !== kind ||
    lease.caller !== callerKey(context) ||
    (source !== undefined && lease.source !== source)
  ) {
    throw new Error('工作树副本传输已过期，请重试。')
  }
  if (lease.busy) {
    throw new Error('工作树副本正在处理。')
  }
  return lease
}

export function touchCopyLease(id: string, lease: CopyLease): void {
  clearTimeout(lease.timer)
  lease.timer = setTimeout(() => {
    if (lease.busy) {
      touchCopyLease(id, lease)
    } else {
      void discardCopyLease(id, lease).catch(() => {})
    }
  }, leaseMs)
  lease.timer.unref()
}

export async function discardCopyLease(id: string, lease: CopyLease): Promise<void> {
  clearTimeout(lease.timer)
  leases.delete(id)
  await rm(lease.directory, { force: true, recursive: true })
}

export async function finishCopyExport(id: string, lease: CopyLease): Promise<number> {
  lease.length = (await stat(lease.file)).size
  lease.busy = false
  touchCopyLease(id, lease)
  return lease.length
}

export async function readCopyChunk(lease: CopyLease, offset: number): Promise<string> {
  const bytes = Buffer.alloc(Math.min(WORKTREE_COPY_CHUNK_BYTES, lease.length - offset))
  const file = await open(lease.file, 'r')
  try {
    const { bytesRead } = await file.read(bytes, 0, bytes.length, offset)
    if (bytesRead !== bytes.length) {
      throw new Error('工作树副本传输不完整。')
    }
    return bytes.toString('base64')
  } finally {
    await file.close()
  }
}

export async function writeCopyChunk(
  lease: CopyLease,
  offset: number,
  data: string
): Promise<void> {
  const bytes = Buffer.from(data, 'base64')
  if (
    bytes.length === 0 ||
    bytes.length > WORKTREE_COPY_CHUNK_BYTES ||
    offset !== lease.offset ||
    offset + bytes.length > lease.length
  ) {
    throw new Error('工作树副本传输顺序无效。')
  }
  lease.busy = true
  try {
    const file = await open(lease.file, offset === 0 ? 'w' : 'a')
    try {
      await file.writeFile(bytes)
      lease.offset += bytes.length
    } finally {
      await file.close()
    }
  } finally {
    lease.busy = false
  }
}

import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import type { Bot } from '../../../../../../../shared/bot-types'
import { botOfHomeWorkspace } from '../../../../../../../shared/bots/bot-homes'
import { normalizeRuntimePathForComparison } from '../../../../../../../shared/file-access/cross-platform-path'
import { buildOrchestrationTaskDisplayMetadata } from '../../../../../../../shared/orchestration/orchestration-task-display'
import { botsRootFolder } from '../../../../../../bots/bot-home'
import { botOfSession } from '../../../../../../bots/bot-session-tabs'
import {
  sessionCallerOf,
  type OrchestrationEntryCaller
} from '../../../../../orchestration/addressing/orchestration-caller-identity'
import type { OrcaRuntimeService } from '../../../../../orca-runtime'
import type { WorkerStartInput } from './worker-start-input'

export const BOT_WORKER_RULES_FILENAME = 'WORKER.md'
export const BOT_WORKER_RULES_MAX_BYTES = 16 * 1024
export const BOT_WORKER_RULES_HEADING_PREFIX = '## Bot Worker Rules (inherited from '
export const BOT_WORKER_RULES_HTML_COMMENT_MARKER = '<!-- bot-worker-rules'

export type InheritedWorkerRulesReceipt = {
  source: string
  bytes: number
  truncated?: true
}

export type LoadedBotWorkerRules = {
  source: string
  content: string
  bytes: number
  truncated: boolean
}

export type BotWorkerRulesRuntime = {
  bots?: Pick<OrcaRuntimeService['bots'], 'enabled' | 'list'>
  lookAround?: Pick<OrcaRuntimeService['lookAround'], 'botOfLook'>
}

export type BotWorkerRulesOptions = {
  botsRoot?: string
  maxBytes?: number
}

export function botWorkerRulesHeading(source: string): string {
  return `${BOT_WORKER_RULES_HEADING_PREFIX}${source})`
}

export function hasInheritedBotWorkerRules(spec: string, source?: string): boolean {
  if (source && spec.includes(botWorkerRulesHeading(source))) {
    return true
  }
  return (
    spec.includes(BOT_WORKER_RULES_HEADING_PREFIX) ||
    spec.includes(BOT_WORKER_RULES_HTML_COMMENT_MARKER)
  )
}

/** Resolves `<botsRoot>/<botFolder>/WORKER.md` only when `<botFolder>` is a safe direct child. */
export function resolveSafeBotWorkerRulesPath(botsRoot: string, botFolder: string): string | null {
  const trimmed = botFolder.trim()
  if (
    !trimmed ||
    trimmed !== botFolder ||
    trimmed === '.' ||
    trimmed === '..' ||
    /[/\\\0]/.test(trimmed)
  ) {
    return null
  }
  const normalizedRoot = resolve(botsRoot)
  const homeDir = resolve(normalizedRoot, trimmed)
  if (
    relative(normalizedRoot, homeDir) !== trimmed ||
    normalizeRuntimePathForComparison(dirname(homeDir)) !==
      normalizeRuntimePathForComparison(normalizedRoot)
  ) {
    return null
  }
  const rulesPath = resolve(homeDir, BOT_WORKER_RULES_FILENAME)
  if (
    relative(homeDir, rulesPath) !== BOT_WORKER_RULES_FILENAME ||
    normalizeRuntimePathForComparison(dirname(rulesPath)) !==
      normalizeRuntimePathForComparison(homeDir)
  ) {
    return null
  }
  return rulesPath
}

function isInsideDirectory(parentDir: string, candidatePath: string): boolean {
  const parent = normalizeRuntimePathForComparison(parentDir)
  const candidate = normalizeRuntimePathForComparison(candidatePath)
  const prefix = parent.endsWith('/') ? parent : `${parent}/`
  return candidate.startsWith(prefix)
}

/** Trims an incomplete trailing UTF-8 sequence so truncation never emits U+FFFD replacement bytes. */
function sliceUtf8Safe(buffer: Buffer, maxBytes: number): Buffer {
  if (buffer.length <= maxBytes) {
    return buffer
  }
  let end = maxBytes
  let back = 0
  while (end > 0 && back < 4 && (buffer[end - 1]! & 0xc0) === 0x80) {
    end -= 1
    back += 1
  }
  if (end > 0) {
    const lead = buffer[end - 1]!
    let expectedLen = 1
    if ((lead & 0xe0) === 0xc0) {
      expectedLen = 2
    } else if ((lead & 0xf0) === 0xe0) {
      expectedLen = 3
    } else if ((lead & 0xf8) === 0xf0) {
      expectedLen = 4
    }
    const availableLen = maxBytes - (end - 1)
    if (availableLen < expectedLen) {
      return buffer.subarray(0, end - 1)
    }
  }
  return buffer.subarray(0, maxBytes)
}

/** Reads `<botsRoot>/<botFolder>/WORKER.md` with containment, symlink, and byte-cap checks. */
export async function loadBotWorkerRules(
  botFolder: string,
  options: BotWorkerRulesOptions = {}
): Promise<LoadedBotWorkerRules | null> {
  const botsRoot = options.botsRoot ?? botsRootFolder()
  const maxBytes = options.maxBytes ?? BOT_WORKER_RULES_MAX_BYTES
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    return null
  }
  const rulesPath = resolveSafeBotWorkerRulesPath(botsRoot, botFolder)
  if (!rulesPath) {
    return null
  }
  const homeDir = dirname(rulesPath)
  let realHomeDir: string
  let realRulesPath: string
  try {
    const entryStat = await lstat(rulesPath)
    if (!entryStat.isFile() && !entryStat.isSymbolicLink()) {
      return null
    }
    realHomeDir = await realpath(homeDir)
    realRulesPath = await realpath(rulesPath)
    if (!isInsideDirectory(realHomeDir, realRulesPath)) {
      return null
    }
  } catch {
    return null
  }

  let rawBuffer: Buffer
  let truncated = false
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(realRulesPath, 'r')
    const fileStat = await handle.stat()
    if (!fileStat.isFile() || fileStat.size === 0) {
      return null
    }
    const readSize = Math.min(fileStat.size, maxBytes + 1)
    const buf = Buffer.allocUnsafe(readSize)
    let offset = 0
    while (offset < readSize) {
      const { bytesRead } = await handle.read(buf, offset, readSize - offset, offset)
      if (bytesRead === 0) {
        break
      }
      offset += bytesRead
    }
    const actual = buf.subarray(0, offset)
    if (actual.length > maxBytes) {
      truncated = true
      rawBuffer = sliceUtf8Safe(actual, maxBytes)
    } else {
      rawBuffer = actual
    }
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }

  const trimmed = rawBuffer
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trim()
  if (!trimmed) {
    return null
  }
  const content = truncated ? `${trimmed}\n\n[Truncated to ${maxBytes} B limit]` : trimmed
  return {
    source: `${botFolder}/${BOT_WORKER_RULES_FILENAME}`,
    content,
    bytes: Buffer.byteLength(content, 'utf8'),
    truncated
  }
}

export function resolveInitiatingBot(
  runtime: BotWorkerRulesRuntime,
  orchestrationCaller: OrchestrationEntryCaller | undefined
): Bot | null {
  if (!runtime.bots?.enabled?.()) {
    return null
  }
  const sessionCaller = sessionCallerOf(orchestrationCaller)
  if (!sessionCaller) {
    return null
  }
  const bots = runtime.bots.list()
  const byWorkspace = botOfHomeWorkspace(bots, sessionCaller.workspaceId)
  if (byWorkspace) {
    return byWorkspace
  }
  const bySession = botOfSession(runtime.bots, sessionCaller.sessionId)
  if (bySession) {
    return bySession
  }
  const lookBotId = runtime.lookAround?.botOfLook?.(sessionCaller.sessionId) ?? null
  return lookBotId ? (bots.find((entry) => entry.id === lookBotId) ?? null) : null
}

export function injectBotWorkerRulesIntoSpec(spec: string, rules: LoadedBotWorkerRules): string {
  return `${botWorkerRulesHeading(rules.source)}\n\n${rules.content}\n\n---\n\n${spec}`
}

export async function applyBotWorkerRulesToStartParams<T extends WorkerStartInput>(
  params: T,
  ctx: {
    runtime: BotWorkerRulesRuntime
    orchestrationCaller?: OrchestrationEntryCaller
  },
  options?: BotWorkerRulesOptions
): Promise<{ params: T; inheritedRules: InheritedWorkerRulesReceipt | undefined }> {
  if (!params.spec) {
    return { params, inheritedRules: undefined }
  }
  const bot = resolveInitiatingBot(ctx.runtime, ctx.orchestrationCaller)
  if (!bot) {
    return { params, inheritedRules: undefined }
  }
  const loaded = await loadBotWorkerRules(bot.folder, options)
  if (!loaded || hasInheritedBotWorkerRules(params.spec, loaded.source)) {
    return { params, inheritedRules: undefined }
  }
  // Preserve the original task's display title so the prepended rules heading does not replace it.
  const preservedTaskTitle =
    params.taskTitle ?? buildOrchestrationTaskDisplayMetadata({ spec: params.spec }).taskTitle
  return {
    params: {
      ...params,
      spec: injectBotWorkerRulesIntoSpec(params.spec, loaded),
      ...(preservedTaskTitle ? { taskTitle: preservedTaskTitle } : {})
    },
    inheritedRules: {
      source: loaded.source,
      bytes: loaded.bytes,
      ...(loaded.truncated ? { truncated: true as const } : {})
    }
  }
}

export function withInheritedBotWorkerRules(
  receipt: unknown,
  inheritedRules: InheritedWorkerRulesReceipt | undefined
): unknown {
  if (!inheritedRules || !receipt || typeof receipt !== 'object') {
    return receipt
  }
  return { ...receipt, inheritedRules }
}

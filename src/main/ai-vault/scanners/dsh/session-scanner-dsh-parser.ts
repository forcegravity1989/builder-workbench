import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { dshSessionIdFromFilePath } from '../../../../shared/dsh-session-log'
import { isWslUncPath } from '../../../../shared/file-access/wsl-paths'
import { orcaDispatchTaskBodyOffset } from '../../../../shared/orchestration/workers/orca-dispatch-status-prompt'
import {
  decodeDshTranscriptEvent,
  isSupportedDshSessionVersion
} from '../../../dsh/dsh-session-transcript'
import { WslTranscriptFsError } from '../../../native-chat/transcript-filesystem/wsl-transcript-fs-error'
import {
  accumulatorSessionIdentity,
  cloneSessionAccumulator,
  createAccumulator,
  finalizeSession,
  updateTimeline
} from '../../parsing/session-scanner-accumulator'
import { consumeCompleteJsonlLines } from '../../parsing/session-scanner-jsonl-reader'
import { addSessionText } from '../../parsing/session-scanner-messages'
import { normalizeTitleText } from '../../parsing/session-scanner-text-normalization'
import { throwIfAiVaultScanCancelled } from '../../scan-lifecycle/ai-vault-scan-cancellation'
import type {
  FileWithMtime,
  ResumableSessionParseState,
  SessionAccumulator
} from '../../session-scanner-types'
import type { TranscriptMessageSink } from '../../transcripts/session-transcript-consumers'
import type { SkippedTranscriptRecord } from '../../transcripts/session-transcript-record-budget'

const RELEVANT_PREFIX_TYPES = [
  '"type":"session"',
  '"type": "session"',
  '"type":"session/title"',
  '"type": "session/title"',
  '"type":"user/message"',
  '"type": "user/message"',
  '"type":"assistant/message"',
  '"type": "assistant/message"',
  '"type":"model/selection"',
  '"type": "model/selection"',
  '"type":"request/context"',
  '"type": "request/context"'
]

function lineBytesNeedDecode(line: Buffer): boolean {
  const head = line.subarray(0, Math.min(line.length, 160)).toString('utf8')
  return RELEVANT_PREFIX_TYPES.some((marker) => head.includes(marker))
}

function isNativeWindowsDshCwd(cwd: string): boolean {
  const path = cwd.replace(/\\/g, '/')
  const normalized = path.replace(/^\/\/\?\/UNC\//i, '//').replace(/^\/\/\?\//, '')
  if (/^[A-Za-z]:\//.test(normalized)) {
    return true
  }
  // A UNC root needs both the server and share.
  return /^\/\/[^/:*?"<>|]+\/[^/:*?"<>|]+(?:\/|$)/.test(normalized) && !isWslUncPath(normalized)
}

function buildDshResumeState(
  accumulator: SessionAccumulator,
  initial: {
    sawHeader: boolean
    headerId: string | null
    headerCwd: string | null
    conflictingHeader: boolean
    unsupportedOrSubagent: boolean
    lineIndex: number
  }
): ResumableSessionParseState {
  let sawHeader = initial.sawHeader
  let headerId = initial.headerId
  let headerCwd = initial.headerCwd
  let conflictingHeader = initial.conflictingHeader
  let unsupportedOrSubagent = initial.unsupportedOrSubagent
  let lineIndex = initial.lineIndex

  const consumeLine = (line: string): void => {
    if (unsupportedOrSubagent) {
      return
    }
    const event = decodeDshTranscriptEvent(line, `dsh-line-${++lineIndex}`)
    if (!event) {
      return
    }
    if (event.kind === 'header') {
      if (sawHeader && (headerId !== event.header.id || headerCwd !== event.header.cwd)) {
        conflictingHeader = true
      }
      sawHeader = true
      if (!isSupportedDshSessionVersion(event.header.version) || event.header.subagent) {
        unsupportedOrSubagent = true
        return
      }
      headerId = event.header.id
      headerCwd = event.header.cwd
      if (event.header.id) {
        accumulator.sessionId = event.header.id
      }
      if (event.header.cwd) {
        accumulator.cwd = event.header.cwd
      }
      if (event.header.createdAt !== null) {
        updateTimeline(accumulator, event.header.createdAt)
      }
      return
    }
    if (event.timestamp !== null) {
      updateTimeline(accumulator, event.timestamp)
    }
    if (event.kind === 'model') {
      if (event.model) {
        accumulator.model = event.model
      }
      return
    }
    if (event.kind === 'title') {
      const normalized = normalizeTitleText(event.title)
      if (normalized) {
        if (event.isFallback) {
          accumulator.fallbackTitle ??= normalized
        } else {
          accumulator.title = normalized
        }
      }
      return
    }
    if (event.kind === 'user') {
      const bodyOffset = orcaDispatchTaskBodyOffset(event.text)
      const text =
        bodyOffset === undefined ? event.text : event.text.slice(bodyOffset).trim() || event.text
      accumulator.messageCount++
      accumulator.lastUserPrompt = text
      if (!accumulator.fallbackTitle) {
        accumulator.fallbackTitle = normalizeTitleText(text)
      }
      addSessionText(accumulator, {
        role: 'user',
        text,
        timestamp: event.timestamp
      })
      return
    }
    if (event.kind === 'assistant') {
      if (event.model) {
        accumulator.model = event.model
      }
      accumulator.totalTokens += event.totalTokens
      if (event.text) {
        accumulator.messageCount++
        addSessionText(accumulator, {
          role: 'assistant',
          text: event.text,
          timestamp: event.timestamp
        })
      }
    }
  }

  return {
    consumeLine,
    consumeLineBytes(line: Buffer) {
      if (unsupportedOrSubagent || !lineBytesNeedDecode(line)) {
        return
      }
      consumeLine(line.toString('utf8'))
    },
    shouldStop: () => unsupportedOrSubagent,
    identity: () => accumulatorSessionIdentity(accumulator),
    clone: () =>
      buildDshResumeState(cloneSessionAccumulator(accumulator), {
        sawHeader,
        headerId,
        headerCwd,
        conflictingHeader,
        unsupportedOrSubagent,
        lineIndex
      }),
    touchFile(file) {
      accumulator.modifiedAt = file.modifiedAt
    },
    finalize(platform, options) {
      if (!sawHeader || unsupportedOrSubagent) {
        return null
      }
      if (
        platform === 'win32' &&
        !isWslUncPath(accumulator.filePath) &&
        (conflictingHeader ||
          !headerId ||
          !/^[A-Za-z0-9][A-Za-z0-9._-]*(?: +[A-Za-z0-9._-]+)*$/.test(headerId) ||
          !headerCwd ||
          !isNativeWindowsDshCwd(headerCwd))
      ) {
        return null
      }
      return finalizeSession(cloneSessionAccumulator(accumulator), platform, options)
    }
  }
}

export function createDshSessionResumeState(
  file: FileWithMtime,
  messages?: TranscriptMessageSink
): ResumableSessionParseState {
  const sessionId = dshSessionIdFromFilePath(file.path)
  return buildDshResumeState(createAccumulator({ agent: 'dsh', file, sessionId, messages }), {
    sawHeader: false,
    headerId: null,
    headerCwd: null,
    conflictingHeader: false,
    unsupportedOrSubagent: false,
    lineIndex: 0
  })
}

/** Parses a DSH JSONL or concatenated-Zstandard session log into a Session History row. */
export async function parseDshSessionFile(
  file: FileWithMtime,
  platform: NodeJS.Platform = process.platform,
  messages?: TranscriptMessageSink,
  signal?: AbortSignal,
  onSkippedRecords?: (records: SkippedTranscriptRecord[]) => void
): Promise<AiVaultSession | null> {
  const state = createDshSessionResumeState(file, messages)
  const drain = messages?.drain
  let previewMessagesTruncated = false
  try {
    const read = await consumeCompleteJsonlLines({
      path: file.path,
      start: 0,
      onLine: (line) => state.consumeLine(line),
      onLineBytes: (line) => state.consumeLineBytes?.(line),
      drain: drain ? () => drain() : undefined,
      shouldStop: () => state.shouldStop?.() === true,
      signal
    })
    if (read.skippedRecords.length > 0) {
      previewMessagesTruncated = true
      onSkippedRecords?.(read.skippedRecords)
    }
    if (read.trailingPartialLine && !state.shouldStop?.()) {
      state.consumeLine(read.trailingPartialLine)
    }
  } catch (error) {
    throwIfAiVaultScanCancelled(signal)
    if (
      error instanceof WslTranscriptFsError ||
      (error instanceof Error && error.name === 'AbortError')
    ) {
      throw error
    }
    // Tolerate a torn trailing zstd frame after a valid header, keeping committed records.
  }
  const session = state.finalize(platform)
  return session && previewMessagesTruncated ? { ...session, previewMessagesTruncated } : session
}

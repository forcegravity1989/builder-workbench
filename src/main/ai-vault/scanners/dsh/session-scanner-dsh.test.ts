import { appendFile, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { constants, zstdCompressSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { selectDshCanonicalGenerationFiles } from '../../../../shared/dsh-session-log'
import { dshEncodedCwdBucket } from '../../../dsh/dsh-transcript-import'
import SyncDatabase from '../../../sqlite/sync-database'
import { SessionParseCacheDatabase } from '../../parse-cache/session-parse-cache-database'
import {
  createSessionParseStats,
  parseAgentSessionFileCached
} from '../../parse-cache/session-scanner-parse-cache'
import { createDshSessionResumeState, parseDshSessionFile } from './session-scanner-dsh-parser'
import { prepareDshImport } from '../../../native-chat/agent-session-journal/history-import/journal-dsh-import'
import {
  LEGACY_IMPORT_BLOCK_LIMITS,
  MAX_LEGACY_IMPORT_RETAINED_BYTES
} from '../../../native-chat/agent-session-journal/history-import/journal-transcript-import-limits'

function dshFrame(rows: readonly Record<string, unknown>[]): Buffer {
  return zstdCompressSync(Buffer.from(`${rows.map((row) => JSON.stringify(row)).join('\n')}\n`), {
    params: { [constants.ZSTD_c_checksumFlag]: 1 }
  })
}

const tempDirs: string[] = []
async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-dsh-vault-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('DSH session scanner and journal import', () => {
  it('decodes multi-frame concatenated zstd logs, skips synthetic injections and subagents, and keeps ordinary forks', async () => {
    const root = await makeTempDir()
    const cwd = join(root, 'repo')
    const mainFile = join(root, 'sessions', '--repo--', 'sess-main', 'session.v4.jsonl.zstd')
    const forkFile = join(root, 'sessions', '--repo--', 'sess-fork', 'session.v4.jsonl')
    const subagentFile = join(root, 'sessions', '--repo--', 'sess-child', 'session.v4.jsonl.zstd')
    const futureFile = join(root, 'sessions', '--repo--', 'sess-future', 'session.v5.jsonl.zstd')

    await Promise.all(
      [mainFile, forkFile, subagentFile, futureFile].map((file) =>
        mkdir(dirname(file), { recursive: true })
      )
    )

    // Two appended independent checksummed zstd frames, matching dsh-session-persistence-jsonl.
    const frame1 = dshFrame([
      {
        type: 'session',
        version: 4,
        id: 'sess-main',
        createdAt: 1780000000000,
        cwd,
        isSeeded: false,
        delegationDepth: 0
      },
      {
        type: 'user/message',
        seq: 1,
        time: 1780000001000,
        data: {
          id: 'u1',
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text: 'Ship DSH support' }]
        }
      },
      {
        type: 'user/message',
        seq: 2,
        time: 1780000001001,
        data: {
          id: 'ctx1',
          role: 'user',
          source: { kind: 'agent-instructions' },
          content: [{ type: 'text', text: '<system-reminder>injected</system-reminder>' }]
        }
      }
    ])
    const frame2 = dshFrame([
      {
        type: 'session/title',
        seq: 3,
        time: 1780000002000,
        data: { title: 'DeepSeek Harness native chat', source: { kind: 'llm' } }
      },
      {
        type: 'assistant/message',
        seq: 4,
        time: 1780000003000,
        data: {
          turn: 1,
          step: 1,
          message: {
            role: 'assistant',
            source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-v4-flash' },
            content: [{ type: 'text', text: 'Done!' }]
          },
          usage: { inputTokens: 120, outputTokens: 30, cacheReadTokens: 90, cacheWriteTokens: 10 }
        }
      }
    ])
    await writeFile(mainFile, Buffer.concat([frame1, frame2]))

    // Ordinary fork carries parentSession without origin: 'subagent' and must remain listed.
    await writeFile(
      forkFile,
      `${[
        JSON.stringify({
          type: 'session',
          version: 4,
          id: 'sess-fork',
          createdAt: 1780000010000,
          cwd,
          parentSession: 'sess-main',
          isSeeded: true,
          delegationDepth: 0
        }),
        JSON.stringify({
          type: 'model/selection',
          time: 1780000010500,
          data: { model: 'deepseek-v4-flash' }
        }),
        JSON.stringify({
          type: 'user/message',
          seq: 1,
          time: 1780000011000,
          data: {
            id: 'u-fork',
            role: 'user',
            source: { kind: 'user' },
            content: [{ type: 'text', text: 'Forked branch' }]
          }
        })
      ].join('\n')}\n`
    )

    // Subagent child carries origin: 'subagent' / delegationDepth > 0 and must stay out of History.
    await writeFile(
      subagentFile,
      dshFrame([
        {
          type: 'session',
          version: 4,
          id: 'sess-child',
          createdAt: 1780000020000,
          cwd,
          parentSession: 'sess-main',
          origin: 'subagent',
          delegationDepth: 1
        },
        {
          type: 'user/message',
          seq: 1,
          time: 1780000021000,
          data: {
            id: 'u-child',
            role: 'user',
            source: { kind: 'user' },
            content: [{ type: 'text', text: 'Child job' }]
          }
        }
      ])
    )

    // Unsupported future format v5 must return null rather than misdecoding.
    await writeFile(
      futureFile,
      dshFrame([{ type: 'session', version: 5, id: 'sess-future', createdAt: 1780000030000, cwd }])
    )

    const fileAt = (path: string, mtimeMs: number) => ({
      path,
      mtimeMs,
      modifiedAt: new Date(mtimeMs).toISOString()
    })

    const parsed = await parseDshSessionFile(fileAt(mainFile, 1780000003000))
    expect(parsed).toMatchObject({
      agent: 'dsh',
      sessionId: 'sess-main',
      cwd,
      title: 'DeepSeek Harness native chat',
      model: 'deepseek-official/deepseek-v4-flash',
      messageCount: 2,
      totalTokens: 250
    })

    const parsedFork = await parseDshSessionFile(fileAt(forkFile, 1780000011000))
    expect(parsedFork).toMatchObject({
      sessionId: 'sess-fork',
      model: 'deepseek-v4-flash',
      messageCount: 1
    })
    await appendFile(
      forkFile,
      `${JSON.stringify({
        type: 'request/context',
        time: 1780000012000,
        data: { model: 'deepseek-v4-pro' }
      })}\n`
    )
    await expect(parseDshSessionFile(fileAt(forkFile, 1780000012000))).resolves.toMatchObject({
      model: 'deepseek-v4-pro',
      messageCount: 1
    })

    await expect(parseDshSessionFile(fileAt(subagentFile, 1780000021000))).resolves.toBeNull()
    await expect(parseDshSessionFile(fileAt(futureFile, 1780000030000))).resolves.toBeNull()

    // Journal import decodes user + assistant messages and enforces cwd ownership.
    const imported = await prepareDshImport(
      'sess-main',
      { filePath: mainFile, source: { providerSessionId: 'sess-main', workspaceCwd: cwd } },
      LEGACY_IMPORT_BLOCK_LIMITS,
      MAX_LEGACY_IMPORT_RETAINED_BYTES
    )
    expect(imported.ok).toBe(true)
    if (imported.ok) {
      expect(imported.items).toHaveLength(2)
    }

    const wrongFolder = await prepareDshImport(
      'sess-main',
      {
        filePath: mainFile,
        source: { providerSessionId: 'sess-main', workspaceCwd: join(root, 'other') }
      },
      LEGACY_IMPORT_BLOCK_LIMITS,
      MAX_LEGACY_IMPORT_RETAINED_BYTES
    )
    expect(wrongFolder.ok).toBe(false)

    const oversized = (mib: number) => ({
      type: 'user/message',
      padding: 'x'.repeat(mib * 1024 * 1024)
    })
    await appendFile(forkFile, `${JSON.stringify(oversized(33))}\n`)
    await appendFile(mainFile, dshFrame([oversized(9)]))
    await expect(parseDshSessionFile(fileAt(mainFile, 1780000040000))).resolves.toMatchObject({
      sessionId: 'sess-main',
      cwd
    })
    await appendFile(mainFile, dshFrame([oversized(11)]))
    for (const [path, sessionId] of [
      [mainFile, 'sess-main'],
      [forkFile, 'sess-fork']
    ] as const) {
      await expect(parseDshSessionFile(fileAt(path, 1780000050000))).resolves.toMatchObject({
        sessionId,
        cwd,
        previewMessagesTruncated: true
      })
    }
  })

  it('selects the highest canonical generation per session directory without falling back past a newer generation', () => {
    const selected = selectDshCanonicalGenerationFiles([
      { path: '/home/u/.dsh/sessions/--a--/s1/session.jsonl.zstd', mtimeMs: 100 },
      { path: '/home/u/.dsh/sessions/--a--/s1/session.v3.jsonl.zstd', mtimeMs: 200 },
      { path: '/home/u/.dsh/sessions/--a--/s1/session.v4.jsonl.zstd', mtimeMs: 150 },
      { path: '/home/u/.dsh/sessions/--a--/s2/session.v4.jsonl', mtimeMs: 300 },
      { path: '/home/u/.dsh/sessions/--a--/s2/session.v5.jsonl.zstd', mtimeMs: 250 }
    ])
    expect(selected.map((file) => file.path).sort()).toEqual([
      '/home/u/.dsh/sessions/--a--/s1/session.v4.jsonl.zstd',
      '/home/u/.dsh/sessions/--a--/s2/session.v5.jsonl.zstd'
    ])
    expect(dshEncodedCwdBucket('/Users/a b/my repo')).toBe('--Users-a~0020b-my~0020repo--')
    expect(dshEncodedCwdBucket('C:\\Users\\dev\\my repo')).toBe('--C-Users-dev-my~0020repo--')
  })

  it('resumes appended concatenated zstd frames incrementally without reparsing earlier frames', async () => {
    const root = await makeTempDir()
    const cwd = join(root, 'repo')
    const file = join(root, 's-inc', 'session.v4.jsonl.zstd')
    await mkdir(join(root, 's-inc'), { recursive: true })
    const frame1 = dshFrame([
      { type: 'session', version: 4, id: 's-inc', createdAt: 1780000100000, cwd },
      {
        type: 'user/message',
        seq: 1,
        time: 1780000101000,
        data: {
          id: 'u1',
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text: 'First turn' }]
        }
      }
    ])
    await writeFile(file, frame1)
    const stats = createSessionParseStats()
    const first = await parseAgentSessionFileCached(
      {
        agent: 'dsh',
        codexHome: null,
        file: {
          path: file,
          mtimeMs: 1000,
          modifiedAt: new Date(1000).toISOString(),
          sizeBytes: frame1.length
        }
      },
      process.platform,
      stats
    )
    expect(first?.messageCount).toBe(1)
    expect(stats.fullParses).toBe(1)

    const frame2 = dshFrame([
      {
        type: 'assistant/message',
        seq: 2,
        time: 1780000102000,
        data: {
          id: 'a1',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Second turn' }] },
          usage: { inputTokens: 10, outputTokens: 5 }
        }
      }
    ])
    const combined = Buffer.concat([frame1, frame2])
    await writeFile(file, combined)
    const second = await parseAgentSessionFileCached(
      {
        agent: 'dsh',
        codexHome: null,
        file: {
          path: file,
          mtimeMs: 2000,
          modifiedAt: new Date(2000).toISOString(),
          sizeBytes: combined.length
        }
      },
      process.platform,
      stats
    )
    expect(second?.messageCount).toBe(2)
    expect(second?.totalTokens).toBe(15)
    expect(stats.incremental).toBe(1)
    expect(stats.fullParses).toBe(1)
  })

  it('salvages complete lines before a truncated trailing zstd frame during chat adoption while rejecting mid-stream checksum corruption and prefixless truncation', async () => {
    const root = await makeTempDir()
    const cwd = join(root, 'repo')
    const tornFile = join(root, 'sessions', '--repo--', 'sess-torn', 'session.v4.jsonl.zstd')
    const corruptFile = join(root, 'sessions', '--repo--', 'sess-corrupt', 'session.v4.jsonl.zstd')
    const midCorruptFile = join(
      root,
      'sessions',
      '--repo--',
      'sess-mid-corrupt',
      'session.v4.jsonl.zstd'
    )
    await Promise.all([
      mkdir(dirname(tornFile), { recursive: true }),
      mkdir(dirname(corruptFile), { recursive: true }),
      mkdir(dirname(midCorruptFile), { recursive: true })
    ])

    const frame1 = dshFrame([
      {
        type: 'session',
        version: 4,
        id: 'sess-torn',
        createdAt: 1780000200000,
        cwd,
        delegationDepth: 0
      },
      {
        type: 'user/message',
        seq: 1,
        time: 1780000201000,
        data: {
          id: 'u1',
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text: 'Committed before crash' }]
        }
      }
    ])
    const frame2 = dshFrame([
      {
        type: 'assistant/message',
        seq: 2,
        time: 1780000202000,
        data: {
          id: 'a1',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Unfinished reply' }] }
        }
      }
    ])
    await writeFile(
      tornFile,
      Buffer.concat([frame1, frame2.subarray(0, Math.floor(frame2.length / 2))])
    )
    await writeFile(corruptFile, frame1.subarray(0, 10))

    // Large multi-chunk frames so Node emits frame 1 records before hitting frame 2's bad checksum.
    const filler = (seed: number) =>
      Array.from(
        { length: 40 },
        (_, i) => `msg-${seed}-${i}-${((i * 7919 + seed) % 9973).toString(36)}`
      ).join(' ')
    const bigFrame1 = dshFrame([
      {
        type: 'session',
        version: 4,
        id: 'sess-mid-corrupt',
        createdAt: 1780000200000,
        cwd,
        delegationDepth: 0
      },
      ...Array.from({ length: 120 }, (_, i) => ({
        type: 'user/message',
        seq: i + 1,
        time: 1780000201000 + i,
        data: {
          id: `u-${i}`,
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text: filler(i) }]
        }
      }))
    ])
    const bigFrame2 = Buffer.from(
      dshFrame(
        Array.from({ length: 120 }, (_, i) => ({
          type: 'assistant/message',
          seq: 200 + i,
          time: 1780000301000 + i,
          data: {
            id: `a-${i}`,
            message: { role: 'assistant', content: [{ type: 'text', text: filler(200 + i) }] }
          }
        }))
      )
    )
    bigFrame2[bigFrame2.length - 1] ^= 0xff
    const bigFrame3 = dshFrame([
      {
        type: 'user/message',
        seq: 400,
        time: 1780000401000,
        data: {
          id: 'u-final',
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text: 'After corrupt middle frame' }]
        }
      }
    ])
    await writeFile(midCorruptFile, Buffer.concat([bigFrame1, bigFrame2, bigFrame3]))

    const vaultSession = await parseDshSessionFile({
      path: tornFile,
      mtimeMs: 1780000202000,
      modifiedAt: new Date(1780000202000).toISOString()
    })
    expect(vaultSession?.messageCount).toBe(1)

    // Session History reads through the parse cache; an unchanged rescan reuses the salvaged entry.
    const tornCandidate = {
      agent: 'dsh' as const,
      codexHome: null,
      file: {
        path: tornFile,
        mtimeMs: 1780000202000,
        modifiedAt: new Date(1780000202000).toISOString(),
        sizeBytes: frame1.length + Math.floor(frame2.length / 2)
      }
    }
    const cacheStats = createSessionParseStats()
    const cachedTorn = await parseAgentSessionFileCached(
      tornCandidate,
      process.platform,
      cacheStats
    )
    expect(cachedTorn?.messageCount).toBe(1)
    const reusedTorn = await parseAgentSessionFileCached(
      tornCandidate,
      process.platform,
      cacheStats
    )
    expect(reusedTorn?.messageCount).toBe(1)
    expect(cacheStats.reused).toBe(1)

    const adopted = await prepareDshImport(
      'sess-torn',
      { filePath: tornFile, source: { providerSessionId: 'sess-torn', workspaceCwd: cwd } },
      LEGACY_IMPORT_BLOCK_LIMITS,
      MAX_LEGACY_IMPORT_RETAINED_BYTES
    )
    expect(adopted.ok).toBe(true)
    if (adopted.ok) {
      expect(adopted.items).toHaveLength(1)
      expect(adopted.sourceEmpty).toBe(false)
    }

    // Ownership validation still applies to salvaged prefixes.
    const wrongCwd = await prepareDshImport(
      'sess-torn',
      {
        filePath: tornFile,
        source: { providerSessionId: 'sess-torn', workspaceCwd: join(root, 'other') }
      },
      LEGACY_IMPORT_BLOCK_LIMITS,
      MAX_LEGACY_IMPORT_RETAINED_BYTES
    )
    expect(wrongCwd.ok).toBe(false)

    // Mid-file checksum corruption (ZSTD_error_checksum_wrong) must not silently drop later frames.
    const midCorrupt = await prepareDshImport(
      'sess-mid-corrupt',
      {
        filePath: midCorruptFile,
        source: { providerSessionId: 'sess-mid-corrupt', workspaceCwd: cwd }
      },
      LEGACY_IMPORT_BLOCK_LIMITS,
      MAX_LEGACY_IMPORT_RETAINED_BYTES
    )
    expect(midCorrupt.ok).toBe(false)

    // Truncated before any committed header/record must still fail adoption.
    const corrupt = await prepareDshImport(
      'sess-corrupt',
      { filePath: corruptFile, source: { providerSessionId: 'sess-corrupt', workspaceCwd: cwd } },
      LEGACY_IMPORT_BLOCK_LIMITS,
      MAX_LEGACY_IMPORT_RETAINED_BYTES
    )
    expect(corrupt.ok).toBe(false)
  })

  it('uses the native Windows header for resume identity while preserving late headers and WSL', async () => {
    const root = await makeTempDir()
    const path = join(root, 'session.v4.jsonl')
    const cwd = 'C:\\work trees\\monica'
    const file = { path, mtimeMs: 1, modifiedAt: new Date(1).toISOString() }
    const header = { type: 'session', version: 4, id: 'session with spaces', cwd }
    for (const fields of [
      { id: undefined },
      { id: 42 },
      { id: '-other' },
      { cwd: undefined },
      { cwd: 'relative/repo' },
      { cwd: '/home/test/repo' },
      { cwd: 'C:repo' },
      { cwd: '\\\\server' },
      { cwd: '\\\\server\\' },
      { cwd: '//' },
      { cwd: '\\\\wsl.localhost\\Ubuntu\\home\\test\\repo' }
    ]) {
      await writeFile(path, `${JSON.stringify({ ...header, ...fields })}\n`)
      await expect(parseDshSessionFile(file, 'win32')).resolves.toBeNull()
    }

    const existingId = 'Session_123.v4-legacy'
    for (const absoluteCwd of ['C:\\', '\\\\server\\share', '//server/share/repo']) {
      await writeFile(path, `${JSON.stringify({ ...header, id: existingId, cwd: absoluteCwd })}\n`)
      await expect(parseDshSessionFile(file, 'win32')).resolves.toMatchObject({
        sessionId: existingId,
        cwd: absoluteCwd
      })
    }

    await writeFile(
      path,
      `${JSON.stringify({ type: 'model/selection', data: { model: 'test' } })}\n${JSON.stringify(
        header
      )}\n`
    )
    await expect(parseDshSessionFile(file, 'win32')).resolves.toMatchObject({
      sessionId: header.id,
      cwd,
      resumeCommand: expect.stringContaining('--resume ""session with spaces""')
    })
    const state = createDshSessionResumeState(file)
    state.consumeLine(JSON.stringify(header))
    const continued = state.clone()
    continued.consumeLine(JSON.stringify({ ...header, id: 'another-session' }))
    expect(continued.finalize('win32')).toBeNull()
    expect(state.clone().finalize('win32')).toMatchObject({ sessionId: header.id, cwd })

    const wsl = createDshSessionResumeState({
      ...file,
      path: '\\\\wsl.localhost\\Ubuntu\\home\\test\\.dsh\\sessions\\repo\\s1\\session.v4.jsonl'
    })
    wsl.consumeLine(JSON.stringify({ ...header, id: undefined, cwd: '/home/test/repo' }))
    expect(wsl.clone().finalize('win32')).toMatchObject({ sessionId: 's1', cwd: '/home/test/repo' })
  })

  it('reparses old Windows DSH history after the cache is reopened on upgrade', async () => {
    const root = await makeTempDir()
    const path = join(root, 'directory-id', 'session.v4.jsonl')
    await mkdir(dirname(path))
    const file = { path, mtimeMs: 1, sizeBytes: 1, modifiedAt: new Date(1).toISOString() }
    await writeFile(path, `${JSON.stringify({ type: 'session', version: 4, cwd: 'C:\\repo' })}\n`)
    // Use the fallback still accepted by the non-Windows scanner to seed the pre-upgrade row.
    const session = await parseDshSessionFile(file, 'linux')
    expect(session?.sessionId).toBe('directory-id')

    const cachePath = join(root, 'parse-cache.sqlite')
    const oldCache = new SessionParseCacheDatabase(cachePath)
    oldCache.write(
      [
        [path, { ...file, platform: 'win32', session }],
        ['linux-control', { ...file, platform: 'linux', session }]
      ],
      1
    )
    oldCache.close()
    const raw = new SyncDatabase(cachePath)
    raw.prepare("DELETE FROM meta WHERE key = 'dsh_native_windows_header_rows_version'").run()
    raw.close()

    const upgraded = new SessionParseCacheDatabase(cachePath)
    try {
      expect(upgraded.read(path)).toBeUndefined()
      expect(upgraded.read('linux-control')?.session?.sessionId).toBe('directory-id')
      const reparsed = await parseDshSessionFile(file, 'win32')
      expect(reparsed).toBeNull()
      upgraded.write([[path, { ...file, platform: 'win32', session: reparsed }]], 2)
    } finally {
      upgraded.close()
    }

    const reopened = new SessionParseCacheDatabase(cachePath)
    try {
      expect(reopened.read(path)?.session).toBeNull()
    } finally {
      reopened.close()
    }
  })

  it('drops cached null DSH rows once on upgrade so salvaged logs reparse', async () => {
    const root = await makeTempDir()
    const logFile = join(root, 'session.v4.jsonl.zstd')
    await writeFile(
      logFile,
      dshFrame([
        { type: 'session', version: 4, id: 'sess-ok', createdAt: 1780000200000, cwd: root }
      ])
    )
    const session = await parseDshSessionFile({
      path: logFile,
      mtimeMs: 1780000200000,
      modifiedAt: new Date(1780000200000).toISOString()
    })
    expect(session).not.toBeNull()
    const cachePath = join(root, 'parse-cache.sqlite')
    const row = { mtimeMs: 1, sizeBytes: 1, platform: process.platform }
    const cache = new SessionParseCacheDatabase(cachePath)
    cache.write(
      [
        ['/s/session.v4.jsonl.zstd', { ...row, session: null }],
        ['/c/rollout.jsonl.zst', { ...row, session: null }],
        ['/s/other.jsonl.zstd', { ...row, session }]
      ],
      1
    )
    cache.close()
    const raw = new SyncDatabase(cachePath)
    raw.prepare("DELETE FROM meta WHERE key = 'dsh_salvaged_prefix_rows_version'").run()
    raw.close()

    const repaired = new SessionParseCacheDatabase(cachePath)
    try {
      expect(repaired.read('/s/session.v4.jsonl.zstd')).toBeUndefined()
      expect(repaired.read('/c/rollout.jsonl.zst')?.session).toBeNull()
      expect(repaired.read('/s/other.jsonl.zstd')?.session?.sessionId).toBe('sess-ok')
    } finally {
      repaired.close()
    }
    const previous = new SyncDatabase(cachePath)
    previous.prepare("DELETE FROM meta WHERE key = 'dsh_model_context_rows_version'").run()
    previous.close()
    const refreshed = new SessionParseCacheDatabase(cachePath)
    try {
      expect(refreshed.read('/s/other.jsonl.zstd')).toBeUndefined()
      expect(refreshed.read('/c/rollout.jsonl.zst')?.session).toBeNull()
    } finally {
      refreshed.close()
    }
  })
})

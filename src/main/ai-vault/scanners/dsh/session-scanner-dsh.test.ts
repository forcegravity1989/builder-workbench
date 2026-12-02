import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { zstdCompressSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildAiVaultLocalResumeStartup } from '../../../../shared/ai-vault/resume/ai-vault-resume-startup'
import { registerTranscriptConsumer } from '../../transcripts/session-transcript-consumers'
import { readWholeTranscript } from '../../transcripts/session-transcript-reader'
import { dshSessionLines } from './session-scanner-dsh-log'
import { scanAiVaultSessions } from '../../session-scanner'
import { isolatedScanRoots } from '../../scanner-fixtures/session-scanner-test-fixtures'
import {
  DSH_FIXTURE_CWD,
  writeDshForkFixture,
  writeDshGenerationFixture,
  writeDshScannerFixture,
  writeDshSubagentFixture
} from './session-scanner-dsh-fixtures'

let tempRoots: string[] = []

afterEach(async () => {
  await Promise.all(tempRoots.map((root) => rm(root, { recursive: true, force: true })))
  tempRoots = []
})

describe('scanAiVaultSessions dsh', () => {
  it('indexes a v4 session across zstd frames and hides its subagent log', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-ai-vault-dsh-'))
    tempRoots.push(root)
    const roots = isolatedScanRoots(root)
    const sessionFile = await writeDshScannerFixture(roots.dshSessionsDir)
    await writeDshSubagentFixture(roots.dshSessionsDir)

    const result = await scanAiVaultSessions({
      ...roots,
      platform: 'win32',
      limit: 20,
      scopePaths: [DSH_FIXTURE_CWD],
      scopeOnly: true
    })

    expect(result.issues).toEqual([])
    expect(result.sessions).toHaveLength(1)
    const session = result.sessions[0]
    expect(session.agent).toBe('dsh')
    expect(session.sessionId).toBe('dsh-session')
    expect(session.title).toBe('Dsh vault title')
    expect(session.cwd).toBe(DSH_FIXTURE_CWD)
    expect(session.model).toBe('dsh-test-model')
    expect(session.totalTokens).toBe(15)
    expect(session.messageCount).toBe(2)
    expect(session.filePath).toBe(sessionFile)
    const host = { platform: 'win32', liveShell: 'powershell', codexHome: null } as const
    const args = { session, host, settings: null }
    const startup = buildAiVaultLocalResumeStartup({ ...args, embedCwd: false })
    expect(startup.cwd).toBe(DSH_FIXTURE_CWD)
    expect(startup.providerSession).toEqual({ key: 'session_id', id: 'dsh-session' })
    expect(startup.command).toMatch(/--backend=dsh.+--resume.+dsh-session/)
    expect(buildAiVaultLocalResumeStartup({ ...args, embedCwd: true }).command).toContain(
      "Set-Location -LiteralPath '" + DSH_FIXTURE_CWD + "' -ErrorAction Continue; if ($?)"
    )
  })

  it('reads the newest generation per directory and keeps ordinary forks', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-ai-vault-dsh-'))
    tempRoots.push(root)
    const roots = isolatedScanRoots(root)
    const newest = await writeDshGenerationFixture(roots.dshSessionsDir)
    await writeDshForkFixture(roots.dshSessionsDir)

    const result = await scanAiVaultSessions({ ...roots, platform: 'win32', limit: 20 })

    expect(result.issues).toEqual([])
    expect(result.sessions.map((session) => session.sessionId).sort()).toEqual([
      'dsh-fork',
      'dsh-gen'
    ])
    const generation = result.sessions.find((session) => session.sessionId === 'dsh-gen')
    expect(generation?.title).toBe('Dsh generation 5')
    expect(generation?.filePath).toBe(newest)
  })
  it('delivers conversation text through the whole transcript reader used by search', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-ai-vault-dsh-'))
    tempRoots.push(root)
    const path = await writeDshScannerFixture(isolatedScanRoots(root).dshSessionsDir)
    const fileStat = await stat(path)
    const messages: string[] = []
    const modes: string[] = []
    const stop = registerTranscriptConsumer({
      beginRead: (read) => {
        modes.push(read.mode)
        return {
          message: (message) => messages.push(message.text),
          finish: () => undefined
        }
      }
    })
    try {
      const session = await readWholeTranscript({
        candidate: {
          agent: 'dsh',
          codexHome: null,
          file: { path, mtimeMs: fileStat.mtimeMs, modifiedAt: fileStat.mtime.toISOString() }
        },
        platform: 'win32',
        indexing: true
      })
      expect(session?.sessionId).toBe('dsh-session')
      expect(modes).toEqual(['replace'])
      expect(messages).toEqual(['Dsh vault title', 'Dsh answer'])
    } finally {
      stop()
    }
  })

  it('reads a plain generation and bounds oversized decompression', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-ai-vault-dsh-'))
    tempRoots.push(root)
    const roots = isolatedScanRoots(root)
    const zstdPath = await writeDshScannerFixture(roots.dshSessionsDir)
    const path = zstdPath.replace('v4.jsonl.zstd', 'v5.jsonl')
    await writeFile(
      path,
      JSON.stringify({ type: 'session', id: 'dsh-session', cwd: DSH_FIXTURE_CWD }) + '\n'
    )
    const result = await scanAiVaultSessions({ ...roots, platform: 'win32' })
    expect(result.sessions.map((session) => session.filePath)).toEqual([path])
    const oversized = zstdCompressSync(Buffer.alloc(9 * 1024 * 1024))
    expect(() => [...dshSessionLines(oversized, true)]).toThrow()
  })
})

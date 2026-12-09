import { appendFile, mkdtemp, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { zstdCompressSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAiVaultResumeCommand } from '../../../../shared/ai-vault/resume/ai-vault-resume-command'
import { afterEach, describe, expect, it } from 'vitest'
import { buildAiVaultLocalResumeStartup } from '../../../../shared/ai-vault/resume/ai-vault-resume-startup'
import { registerTranscriptConsumer } from '../../transcripts/session-transcript-consumers'
import { readWholeTranscript } from '../../transcripts/session-transcript-reader'
import { MAX_SESSION_TRANSCRIPT_RECORD_BYTES } from '../../transcripts/session-transcript-record-budget'
import { parseDshSessionFile } from './session-scanner-dsh-parser'
import { scanAiVaultSessions } from '../../session-scanner'
import { AI_VAULT_SCOPE_CWD_SOURCES } from '../../scope/session-scope-cwd'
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
    expect(startup.command).toContain('Set-Location -LiteralPath')
    expect(buildAiVaultLocalResumeStartup({ ...args, embedCwd: true }).command).toContain(
      `Set-Location -LiteralPath '${DSH_FIXTURE_CWD}' -ErrorAction Continue; if ($?)`
    )

    for (const cwd of ['C:\\Sessions\\%USERNAME%', '\\\\server\\share\\Session']) {
      const session = { agent: 'dsh', cwd, sessionId: 'dsh-session', codexHome: null } as const
      const host = { platform: 'win32', liveShell: 'cmd', codexHome: null } as const
      const commands = [
        buildAiVaultResumeCommand({ ...session, platform: 'win32' }),
        buildAiVaultLocalResumeStartup({ session, host, settings: null, embedCwd: true }).command,
        buildAiVaultLocalResumeStartup({ session, host, settings: null, embedCwd: false }).command
      ]

      for (const command of commands) {
        const prefix = 'powershell.exe -NoProfile -EncodedCommand '
        expect(command.startsWith(prefix)).toBe(true)
        const script = Buffer.from(command.slice(prefix.length), 'base64').toString('utf16le')
        expect(script).toContain('Set-Location -LiteralPath')
        expect(script).toContain(cwd)
        expect(script).toContain('if ($?)')
        expect(script).toMatch(/--backend=dsh.+--resume.+dsh-session/)
      }
    }
  })

  it('reads scoped cwd from the opening frame without decoding the transcript tail', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-ai-vault-dsh-'))
    tempRoots.push(root)
    const path = join(root, 'session.v4.jsonl.zstd')
    const header = JSON.stringify({ type: 'session', id: 'sample', cwd: DSH_FIXTURE_CWD })
    await writeFile(
      path,
      Buffer.concat([
        zstdCompressSync(Buffer.from(`${header}\n`)),
        Buffer.from('invalid second frame')
      ])
    )
    const source = AI_VAULT_SCOPE_CWD_SOURCES.dsh
    expect(source.kind).toBe('read')
    if (source.kind === 'read') {
      await expect(
        source.readCwd({
          agent: 'dsh',
          codexHome: null,
          file: { path, mtimeMs: 0, modifiedAt: '' }
        })
      ).resolves.toEqual({ cwd: DSH_FIXTURE_CWD })
    }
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
    expect(generation?.title).toBe('Dsh generation 4')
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

  it('keeps a resumable row when an on-disk or decoded record exceeds the limit', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-ai-vault-dsh-'))
    tempRoots.push(root)
    const roots = isolatedScanRoots(root)
    const zstdPath = await writeDshScannerFixture(roots.dshSessionsDir)
    const path = zstdPath.replace('v4.jsonl.zstd', 'v5.jsonl')
    await writeFile(
      path,
      `${JSON.stringify({ type: 'session', id: 'dsh-session', cwd: DSH_FIXTURE_CWD })}\n`
    )
    const result = await scanAiVaultSessions({ ...roots, platform: 'win32' })
    expect(result.sessions.map((session) => session.filePath)).toEqual([path])
    await truncate(path, 33 * 1024 * 1024)
    const oversizedFile = await parseDshSessionFile({ path, mtimeMs: 0, modifiedAt: '' }, 'win32')
    expect(oversizedFile).toMatchObject({
      sessionId: 'dsh-session',
      cwd: DSH_FIXTURE_CWD,
      previewMessagesTruncated: true
    })

    await appendFile(zstdPath, zstdCompressSync(Buffer.alloc(MAX_SESSION_TRANSCRIPT_RECORD_BYTES + 1)))
    const oversizedFrame = await parseDshSessionFile(
      { path: zstdPath, mtimeMs: 0, modifiedAt: '' },
      'win32'
    )
    expect(oversizedFrame).toMatchObject({
      sessionId: 'dsh-session',
      cwd: DSH_FIXTURE_CWD,
      title: 'Dsh vault title',
      previewMessagesTruncated: true
    })
  })
})

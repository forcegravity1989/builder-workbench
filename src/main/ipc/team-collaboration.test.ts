import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as PreflightCommandExec from './preflight/preflight-command-exec'
import type * as WelinkCredentialsReader from '../workbench/team-collaboration/welink-credentials-reader'
import {
  _resetWelinkCliPacingForTests,
  notifyWelinkRateLimit
} from '../workbench/reporting/welink-cli-pacing'
import { WelinkReportError } from '../workbench/reporting/welink-onebox-client'
import { _setLocalWelinkCliBinaryCacheForTests } from '../workbench/reporting/welink-cli-executable'
import {
  _resetTeamCacheMemoryForTests,
  DIRECTORY_FRESH_TTL_MS,
  flushTeamCacheWritesForTests,
  MEMBERS_CACHE_TTL_MS
} from '../workbench/team-collaboration/team-directory-cache'
import {
  _resetTeamDirectoryClientForTests,
  readTeamDirectory,
  writeTeamDirectory
} from '../workbench/team-collaboration/team-directory-client'
import {
  listTeamGroupSpaces,
  ONEBOX_ORIGIN,
  SSO_LOGIN_MARKER
} from '../workbench/team-collaboration/onebox-group-space-client'
import { syncTeamHosts } from '../workbench/team-collaboration/team-host-sync'
import {
  invalidateCurrentMemberCache,
  resolveMemberName
} from '../workbench/team-collaboration/team-membership-client'
import { readLocalWelinkCredentials } from '../workbench/team-collaboration/welink-credentials-reader'
import { listEnvironments } from '../../shared/remote-runtime/host-store/runtime-environment-store'
import { encodePairingOffer } from '../../shared/remote-runtime/pairing/pairing'
import { teamHostLabels } from '../../shared/team-host-refresh'

const { execLocalMock, readCredsMock } = vi.hoisted(() => ({
  execLocalMock: vi.fn(),
  readCredsMock: vi.fn()
}))

vi.mock('./preflight/preflight-command-exec', async (importOriginal) => {
  const actual = await importOriginal<typeof PreflightCommandExec>()
  return { ...actual, execLocalPreflightCommandOrThrow: execLocalMock }
})

vi.mock('../workbench/team-collaboration/welink-credentials-reader', async (importOriginal) => {
  const actual = await importOriginal<typeof WelinkCredentialsReader>()
  return {
    ...actual,
    readLocalWelinkCredentials: (...args: Parameters<typeof actual.readLocalWelinkCredentials>) =>
      readCredsMock.getMockImplementation()
        ? readCredsMock(...args)
        : actual.readLocalWelinkCredentials(...args)
  }
})

function makeTeamJson(
  groupId: string,
  spaceId: string,
  projectName = 'alpha',
  hosts: Record<string, unknown>[] = [
    { member_id: 'u001', name: 'Alice', identity_source: 'welink-cli' }
  ]
): string {
  return `${JSON.stringify({ schema_version: 1, team_group_id: groupId, team_space_id: spaceId, identity_source: 'welink-cli', hosts, projects: projectName ? [{ repo_id: 'repo-1', name: projectName }] : [] }, null, 2)}\n`
}

function md5Of(text: string): string {
  return createHash('md5').update(text, 'utf8').digest('hex')
}

const asRoster = (ids: string[]) =>
  ids.map((memberAccount) => ({ memberAccount, memberType: 'TYPE_USER' }))
const asContacts = (map: Record<string, string>) =>
  Object.entries(map).map(([personAccount, chineseName]) => ({ personAccount, chineseName }))

function mockColdReadCli(args: {
  groupId: string
  spaceId: string
  fileId?: string
  folderId?: string
  teamJson: string
  roster?: { memberAccount: string; memberType: string }[]
  contacts?: { personAccount: string; chineseName: string }[]
  contactCode?: string
  personSearch?: Record<string, string>
  onCommand?: (subcmd: string) => void
}) {
  const fileId = args.fileId ?? '2'
  const folderId = args.folderId ?? '1'
  const fileMd5 = md5Of(args.teamJson)
  execLocalMock.mockImplementation(async (_bin: string, cliArgs: string[]) => {
    const sub = cliArgs.slice(0, 2).join(' ')
    args.onCommand?.(sub)
    if (sub === 'im query-group-member') {
      return {
        stdout: JSON.stringify({
          members: args.roster ?? [{ memberAccount: 'u001', memberType: 'TYPE_USER' }]
        }),
        stderr: ''
      }
    }
    if (sub === 'contact detail') {
      const requested = new Set(cliArgs.slice(2).map((id) => id.toLowerCase()))
      const allContacts = args.contacts ?? [{ personAccount: 'u001', chineseName: 'Alice' }]
      const matched = allContacts.filter((c) => requested.has(c.personAccount.toLowerCase()))
      const code = args.contactCode ?? (matched.length === 0 ? '47111' : '0')
      return {
        stdout: JSON.stringify({ code, users: matched }),
        stderr: ''
      }
    }
    if (sub === 'search person') {
      const textIdx = cliArgs.indexOf('--text')
      const query = (textIdx !== -1 ? cliArgs[textIdx + 1] : '')?.toLowerCase() ?? ''
      const hit = args.personSearch?.[query]
      return {
        stdout: JSON.stringify({
          search_cli_person: {
            code: '200',
            data: hit ? [{ w3account: query, chineseName: hit }] : []
          }
        }),
        stderr: ''
      }
    }
    if (sub === 'onebox node-search') {
      const file = {
        id: Number(fileId),
        name: 'team.json',
        parent: Number(folderId),
        md5: fileMd5,
        path: [{ id: Number(folderId), name: 'BW', parent: 0 }]
      }
      return {
        stdout: JSON.stringify({
          files: [file],
          folders: [],
          limit: 100,
          offset: 0,
          totalCount: 1
        }),
        stderr: ''
      }
    }
    if (sub === 'onebox file-info') {
      const info = {
        id: Number(fileId),
        name: 'team.json',
        md5: fileMd5,
        parent: Number(folderId),
        modifiedAt: Date.now(),
        versions: 1
      }
      return { stdout: JSON.stringify(info), stderr: '' }
    }
    if (sub === 'onebox file-download') {
      const outIdx = cliArgs.indexOf('--output')
      const outDir = cliArgs[outIdx + 1]
      await writeFile(join(outDir, 'team.json'), args.teamJson, 'utf8')
      return { stdout: 'Download completed!', stderr: '' }
    }
    throw new Error(`Unexpected CLI call: ${cliArgs.join(' ')}`)
  })
}

function mockWriteCli(args: {
  existingFileId?: number | null
  uploadedFileId: number
  onFullCommand?: (cmd: string) => void
}) {
  execLocalMock.mockImplementation(async (_bin: string, cliArgs: string[]) => {
    args.onFullCommand?.(cliArgs.join(' '))
    const sub = cliArgs.slice(0, 2).join(' ')
    if (sub === 'onebox folder-list') {
      const files = args.existingFileId ? [{ id: args.existingFileId, name: 'team.json' }] : []
      const folders = args.existingFileId ? [] : [{ id: 1, name: 'BW' }]
      return {
        stdout: JSON.stringify({ files, folders, limit: 20, offset: 0, totalCount: 1 }),
        stderr: ''
      }
    }
    if (sub === 'onebox file-upload') {
      return { stdout: `Upload completed!\nFile ID: ${args.uploadedFileId}\n`, stderr: '' }
    }
    if (sub === 'onebox file-remove') {
      return { stdout: 'ok', stderr: '' }
    }
    throw new Error(`Unexpected write CLI call: ${cliArgs.join(' ')}`)
  })
}

describe('WeLink P0+P1 team sync architecture', () => {
  let userDataDir: string

  beforeEach(async () => {
    userDataDir = await mkdtemp(join(tmpdir(), 'bw-team-p0p1-'))
    execLocalMock.mockReset()
    readCredsMock.mockReset()
    readCredsMock.mockResolvedValue({ memberId: 'u001', authenticated: true })
    _setLocalWelinkCliBinaryCacheForTests(null)
    _resetWelinkCliPacingForTests(0)
    _resetTeamDirectoryClientForTests()
    _resetTeamCacheMemoryForTests()
    invalidateCurrentMemberCache()
  })

  afterEach(async () => {
    vi.useRealTimers()
    _resetWelinkCliPacingForTests()
    _setLocalWelinkCliBinaryCacheForTests(undefined)
    await flushTeamCacheWritesForTests(userDataDir)
    await rm(userDataDir, { recursive: true, force: true })
  })

  it('persists Disk SWR snapshot across restarts (0ms hit) and skips download when file-info MD5 matches', async () => {
    const teamJson = makeTeamJson('1001', '2001', 'phoenix')
    const commands: string[] = []
    mockColdReadCli({
      groupId: '1001',
      spaceId: '2001',
      teamJson,
      onCommand: (cmd) => commands.push(cmd)
    })

    // Cold read uses node-search (not 2x folder-list) and credentials.json (no auth status).
    const first = await readTeamDirectory({
      route: {},
      groupId: '1001',
      spaceId: '2001',
      userDataPath: userDataDir
    })
    await flushTeamCacheWritesForTests(userDataDir)
    expect(first.directory.projects[0]?.name).toBe('phoenix')
    expect(first.currentMemberId).toBe('u001')
    expect(commands).not.toContain('auth status')
    expect(commands).not.toContain('onebox folder-list')
    expect(commands).toContain('onebox node-search')
    expect(commands).toContain('onebox file-download')

    // Simulate app restart: clear all in-memory state, keep disk file.
    _resetTeamDirectoryClientForTests()
    _resetTeamCacheMemoryForTests()
    commands.length = 0

    // Fresh Disk SWR hit (<10m): 0 CLI calls!
    const afterRestart = await readTeamDirectory({
      route: {},
      groupId: '1001',
      spaceId: '2001',
      userDataPath: userDataDir
    })
    expect(afterRestart.directory.projects[0]?.name).toBe('phoenix')
    expect(commands).toHaveLength(0)

    // Advance past 10m Fresh TTL (still within 6h member cache & 24h stale TTL):
    // Returns stale cache immediately, background revalidation only runs `onebox file-info`
    // (MD5 matches -> skips file-download AND skips im query-group-member!).
    const baseNow = Date.now()
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow + DIRECTORY_FRESH_TTL_MS + 1_000)
    try {
      _resetTeamDirectoryClientForTests()
      commands.length = 0
      const staleHit = await readTeamDirectory({
        route: {},
        groupId: '1001',
        spaceId: '2001',
        userDataPath: userDataDir
      })
      expect(staleHit.directory.projects[0]?.name).toBe('phoenix')
      // Wait for background single-flight refresh to settle.
      await vi.waitFor(() => {
        expect(commands).toEqual(['onebox file-info'])
      })
      await flushTeamCacheWritesForTests(userDataDir)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('re-downloads when file-info MD5 changes and refreshes members on force refresh or after 6h TTL', async () => {
    const v1 = makeTeamJson('1002', '2002', 'v1-proj')
    const v2 = makeTeamJson('1002', '2002', 'v2-proj')
    const commands: string[] = []
    mockColdReadCli({
      groupId: '1002',
      spaceId: '2002',
      teamJson: v1,
      onCommand: (cmd) => commands.push(cmd)
    })

    await readTeamDirectory({
      route: {},
      groupId: '1002',
      spaceId: '2002',
      userDataPath: userDataDir
    })
    await flushTeamCacheWritesForTests(userDataDir)

    // Remote team.json changes (different MD5). Force refresh re-fetches members + downloads v2.
    commands.length = 0
    mockColdReadCli({
      groupId: '1002',
      spaceId: '2002',
      teamJson: v2,
      onCommand: (cmd) => commands.push(cmd)
    })
    const refreshed = await readTeamDirectory({
      route: {},
      groupId: '1002',
      spaceId: '2002',
      userDataPath: userDataDir,
      refresh: true
    })
    expect(refreshed.directory.projects[0]?.name).toBe('v2-proj')
    expect(commands).toContain('im query-group-member')
    expect(commands).toContain('onebox file-info')
    expect(commands).toContain('onebox file-download')

    // On the SAME `userDataDir` that already has a fresh `persisted` cache (`membersSyncedAt > 0`, `< 6h`),
    // simulate new member `u002` joining and run `forHostRefresh: true`:
    // (a) an ordinary `readTeamDirectory` within 10m WITHOUT resetting memory must hydrate `u002`;
    // (b) an ordinary `readTeamDirectory` after 10m but still within 6h must also hydrate new member `u003`.
    await flushTeamCacheWritesForTests(userDataDir)
    commands.length = 0
    mockColdReadCli({
      groupId: '1002',
      spaceId: '2002',
      teamJson: v2,
      roster: asRoster(['u001', 'u002']),
      contacts: asContacts({ u001: 'Alice', u002: 'Bob' }),
      onCommand: (cmd) => commands.push(cmd)
    })

    const hostRefreshed = await readTeamDirectory({
      route: {},
      groupId: '1002',
      spaceId: '2002',
      userDataPath: userDataDir,
      refresh: true,
      forHostRefresh: true
    })
    await flushTeamCacheWritesForTests(userDataDir)
    expect(commands).not.toContain('contact detail')
    expect(hostRefreshed.directory.hosts.find((m) => m.member_id === 'u001')?.name).toBe('Alice')
    expect(hostRefreshed.directory.hosts.find((m) => m.member_id === 'u002')?.name).toBeUndefined()

    // (a) Within 10 minutes, without resetting in-memory caches, ordinary read hydrates u002's name.
    commands.length = 0
    const within10m = await readTeamDirectory({
      route: {},
      groupId: '1002',
      spaceId: '2002',
      userDataPath: userDataDir
    })
    await flushTeamCacheWritesForTests(userDataDir)
    expect(commands).toContain('contact detail')
    expect(within10m.directory.hosts.find((m) => m.member_id === 'u002')?.name).toBe('Bob')

    // (b) Past 10 minutes, still within original 6h member TTL, another new member u003 added during
    // `forHostRefresh` on the populated cache must still hydrate on ordinary `readTeamDirectory`.
    commands.length = 0
    mockColdReadCli({
      groupId: '1002',
      spaceId: '2002',
      teamJson: v2,
      roster: asRoster(['u001', 'u002', 'u003']),
      contacts: asContacts({ u001: 'Alice', u002: 'Bob', u003: 'Carol' }),
      onCommand: (cmd) => commands.push(cmd)
    })
    await readTeamDirectory({
      route: {},
      groupId: '1002',
      spaceId: '2002',
      userDataPath: userDataDir,
      refresh: true,
      forHostRefresh: true
    })
    await flushTeamCacheWritesForTests(userDataDir)
    expect(commands).not.toContain('contact detail')

    const tBase = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(tBase + DIRECTORY_FRESH_TTL_MS + 1_000)
    try {
      commands.length = 0
      const after10mWithin6h = await readTeamDirectory({
        route: {},
        groupId: '1002',
        spaceId: '2002',
        userDataPath: userDataDir
      })
      await flushTeamCacheWritesForTests(userDataDir)
      expect(commands).toContain('contact detail')
      expect(after10mWithin6h.directory.hosts.find((m) => m.member_id === 'u003')?.name).toBe(
        'Carol'
      )
    } finally {
      clock.mockRestore()
    }

    // After 6h member cache expires, background refresh re-fetches group members.
    const baseNow = Date.now()
    const nowSpy = vi
      .spyOn(Date, 'now')
      .mockReturnValue(baseNow + DIRECTORY_FRESH_TTL_MS + MEMBERS_CACHE_TTL_MS + 2_000)
    try {
      _resetTeamDirectoryClientForTests()
      commands.length = 0
      await readTeamDirectory({
        route: {},
        groupId: '1002',
        spaceId: '2002',
        userDataPath: userDataDir
      })
      await vi.waitFor(() => {
        expect(commands).toContain('im query-group-member')
      })
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('deduplicates concurrent reads (Single-Flight) and returns cached snapshot during 429 cooldown', async () => {
    const teamJson = makeTeamJson('1003', '2003', 'sf-proj')
    let memberCalls = 0
    mockColdReadCli({
      groupId: '1003',
      spaceId: '2003',
      teamJson,
      onCommand: (cmd) => {
        if (cmd === 'im query-group-member') {
          memberCalls += 1
        }
      }
    })

    const [a, b, c] = await Promise.all([
      readTeamDirectory({ route: {}, groupId: '1003', spaceId: '2003', userDataPath: userDataDir }),
      readTeamDirectory({ route: {}, groupId: '1003', spaceId: '2003', userDataPath: userDataDir }),
      readTeamDirectory({ route: {}, groupId: '1003', spaceId: '2003', userDataPath: userDataDir })
    ])
    await flushTeamCacheWritesForTests(userDataDir)
    expect(memberCalls).toBe(1)
    expect(a.directory.projects[0]?.name).toBe('sf-proj')
    expect(b.directory.projects[0]?.name).toBe('sf-proj')
    expect(c.directory.projects[0]?.name).toBe('sf-proj')

    // During active 429 circuit-breaker cooldown, stale read returns cached entry with 0 CLI calls.
    _resetWelinkCliPacingForTests(5_500, 1_400, 6_000, 0)
    notifyWelinkRateLimit()
    const baseNow = Date.now()
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow + DIRECTORY_FRESH_TTL_MS + 1_000)
    try {
      _resetTeamDirectoryClientForTests()
      execLocalMock.mockReset()
      const degraded = await readTeamDirectory({
        route: {},
        groupId: '1003',
        spaceId: '2003',
        userDataPath: userDataDir
      })
      expect(degraded.directory.projects[0]?.name).toBe('sf-proj')
      expect(execLocalMock).not.toHaveBeenCalled()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('reads credentials.json directly without spawning CLI and falls back gracefully when corrupt', async () => {
    const credsPath = join(userDataDir, 'credentials.json')
    await writeFile(
      credsPath,
      JSON.stringify({
        uid: 'w00123456',
        userToken: 'tok-live',
        tokenFetchedAt: new Date().toISOString(),
        expiresIn: 1800
      }),
      'utf8'
    )
    readCredsMock.mockReset()
    const valid = await readLocalWelinkCredentials({ filePath: credsPath })
    expect(valid).toEqual({ memberId: 'w00123456', authenticated: true })

    await writeFile(credsPath, '{corrupt-json', 'utf8')
    const invalid = await readLocalWelinkCredentials({ filePath: credsPath })
    expect(invalid).toBeNull()
  })

  it('writeTeamDirectory reuses cached bwFolderId without listing root twice and updates Disk SWR', async () => {
    const teamJson = makeTeamJson('1004', '2004', 'before-write')
    mockColdReadCli({ groupId: '1004', spaceId: '2004', fileId: '2', folderId: '1', teamJson })
    const initial = await readTeamDirectory({
      route: {},
      groupId: '1004',
      spaceId: '2004',
      userDataPath: userDataDir
    })
    await flushTeamCacheWritesForTests(userDataDir)

    const writeCommands: string[] = []
    mockWriteCli({
      existingFileId: 2,
      uploadedFileId: 3,
      onFullCommand: (cmd) => writeCommands.push(cmd)
    })

    const nextDir = {
      ...initial.directory,
      projects: [{ repo_id: 'repo-2', name: 'after-write' }]
    }
    const written = await writeTeamDirectory({
      route: {},
      directory: nextDir,
      userDataPath: userDataDir,
      baseFileId: '2'
    })
    await flushTeamCacheWritesForTests(userDataDir)
    expect(written.fileId).toBe('3')
    // Listed cached BW folderId=1 directly — zero root folder-id=0 calls!
    expect(writeCommands.filter((c) => c.includes('--folder-id 0'))).toHaveLength(0)
    expect(writeCommands.filter((c) => c.includes('--folder-id 1'))).toHaveLength(1)

    // Subsequent read hits updated Disk SWR immediately with 0 CLI calls.
    execLocalMock.mockReset()
    const afterWrite = await readTeamDirectory({
      route: {},
      groupId: '1004',
      spaceId: '2004',
      userDataPath: userDataDir
    })
    expect(afterWrite.directory.projects[0]?.name).toBe('after-write')
    expect(execLocalMock).not.toHaveBeenCalled()
  })

  it('aborts sibling queued branch immediately when one branch fails (zero zombie CLI calls)', async () => {
    _resetWelinkCliPacingForTests(5_500, 1_400, 6_000, 0)
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const startedCommands: string[] = []
    execLocalMock.mockImplementation(async (_bin: string, cliArgs: string[]) => {
      const sub = cliArgs.slice(0, 2).join(' ')
      startedCommands.push(sub)
      if (sub === 'im query-group-member') {
        throw new WelinkReportError('auth', 'token expired')
      }
      return { stdout: '{}', stderr: '' }
    })

    const pending = readTeamDirectory({
      route: {},
      groupId: '1005',
      spaceId: '2005',
      userDataPath: userDataDir
    })
    const assertion = expect(pending).rejects.toMatchObject({ category: 'auth' })
    await vi.advanceTimersByTimeAsync(10)
    await assertion
    // Advance past minGapMs: the queued sibling `onebox node-search` must have been aborted and never spawned.
    await vi.advanceTimersByTimeAsync(5_000)
    expect(startedCommands).toEqual(['im query-group-member'])
  })

  it('seeds in-memory snapshot on fresh bind and writeTeamDirectory without disk flush, and skips member queries on skipMembersRefresh (#1296)', async () => {
    const teamJson = makeTeamJson('1006', '2006', 'bind-once')
    const commands: string[] = []
    mockColdReadCli({
      groupId: '1006',
      spaceId: '2006',
      teamJson,
      onCommand: (cmd) => commands.push(cmd)
    })

    const bound = await readTeamDirectory({
      route: {},
      groupId: '1006',
      spaceId: '2006',
      userDataPath: userDataDir,
      fresh: true
    })
    expect(bound.directory.projects[0]?.name).toBe('bind-once')

    // Immediate post-bind sync read hits the seeded in-memory snapshot with 0 extra CLI calls.
    commands.length = 0
    const followUp = await readTeamDirectory({
      route: {},
      groupId: '1006',
      spaceId: '2006',
      userDataPath: userDataDir
    })
    expect(followUp.directory.projects[0]?.name).toBe('bind-once')
    expect(commands).toHaveLength(0)

    // Post-write readback confirmation with skipMembersRefresh validates OneBox file without
    // re-running `im query-group-member` or `contact detail`.
    commands.length = 0
    const confirmed = await readTeamDirectory({
      route: {},
      groupId: '1006',
      spaceId: '2006',
      userDataPath: userDataDir,
      refresh: true,
      skipMembersRefresh: true
    })
    expect(confirmed.directory.projects[0]?.name).toBe('bind-once')
    expect(commands).not.toContain('im query-group-member')
    expect(commands).not.toContain('contact detail')
    expect(commands).toContain('onebox file-info')

    // Write an updated directory, then read immediately without calling flushTeamCacheWritesForTests.
    mockWriteCli({ existingFileId: 2, uploadedFileId: 4 })
    await writeTeamDirectory({
      route: {},
      directory: { ...bound.directory, projects: [{ repo_id: 'repo-9', name: 'saved-now' }] },
      userDataPath: userDataDir,
      baseFileId: '2'
    })
    execLocalMock.mockReset()
    const immediateAfterWrite = await readTeamDirectory({
      route: {},
      groupId: '1006',
      spaceId: '2006',
      userDataPath: userDataDir
    })
    expect(immediateAfterWrite.directory.projects[0]?.name).toBe('saved-now')
    expect(immediateAfterWrite.fileId).toBe('4')
    expect(execLocalMock).not.toHaveBeenCalled()
  })

  it('survives two consecutive 429 rate-limit cooldowns automatically without failing early (#1296)', async () => {
    _resetWelinkCliPacingForTests(5_500, 1_400, 6_000, 0)
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const teamJson = makeTeamJson('1007', '2007', 'auto-recovered')
    let memberAttempts = 0
    mockColdReadCli({
      groupId: '1007',
      spaceId: '2007',
      teamJson,
      onCommand: (sub) => {
        if (sub === 'im query-group-member') {
          memberAttempts += 1
          if (memberAttempts <= 2) {
            throw new WelinkReportError('rate-limit', 'Error: status 429 Frequency Control')
          }
        }
      }
    })

    const pending = readTeamDirectory({
      route: {},
      groupId: '1007',
      spaceId: '2007',
      userDataPath: userDataDir
    })
    // Advance in steps so real fs I/O (cache read/write & temp file download) settles between fake timers.
    let settled = false
    void pending.finally(() => {
      settled = true
    })
    for (let i = 0; i < 20 && !settled; i += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve))
      await vi.advanceTimersByTimeAsync(2_000)
    }
    const result = await pending
    expect(memberAttempts).toBe(3)
    expect(result.directory.projects[0]?.name).toBe('auto-recovered')
  })

  it('does not poison memory or disk SWR with null currentMemberId on cold writeTeamDirectory — ordinary read (refresh: false) resolves real memberId (Item ①)', async () => {
    const nextDir = {
      schema_version: 1 as const,
      team_group_id: '1008',
      team_space_id: '2008',
      identity_source: 'welink-cli' as const,
      hosts: [{ member_id: 'u001', name: 'Alice', identity_source: 'welink-cli' as const }],
      projects: [{ repo_id: 'repo-8', name: 'cold-write-proj' }]
    }
    mockWriteCli({ existingFileId: null, uploadedFileId: 88 })

    // Cold write with no prior cached currentMemberId must NOT seed memory or disk SWR with null.
    const written = await writeTeamDirectory({
      route: {},
      directory: nextDir,
      userDataPath: userDataDir,
      baseFileId: null
    })
    expect(written.fileId).toBe('88')

    // Ordinary read (refresh: false) must NOT return a poisoned null currentMemberId from disk SWR.
    const teamJson = makeTeamJson('1008', '2008', 'cold-write-proj')
    mockColdReadCli({ groupId: '1008', spaceId: '2008', fileId: '88', folderId: '1', teamJson })
    const readBack = await readTeamDirectory({
      route: {},
      groupId: '1008',
      spaceId: '2008',
      userDataPath: userDataDir,
      refresh: false
    })
    expect(readBack.currentMemberId).toBe('u001')
    expect(readBack.directory.projects[0]?.name).toBe('cold-write-proj')
  })

  it('Item ③: covers cold first open, stale-cookie delayed update, real signed-out states, and persistent 401/403 with actual HTTP requests', async () => {
    const okSpaces = (id: number, name: string, curNumbers: number, ownedByUserName: string) => ({
      status: 200,
      url: `${ONEBOX_ORIGIN}/api`,
      text: async () =>
        JSON.stringify({ data: { content: [{ id, name, curNumbers, ownedByUserName }] } })
    })
    // Scenario 1: Cold first open (no prior CSRF) succeeds without reopening dropdown.
    let coldFetchCalls = 0
    let coldCsrf: string | null = null
    const coldOpen = await listTeamGroupSpaces({
      resolvePartition: async () => ({ partition: 'persist:w3-demo' }),
      warmSession: async () => {
        coldCsrf = 'csrf-fresh-1'
        return { finalUrl: `https://${SSO_LOGIN_MARKER}/sso-redirect` }
      },
      readCsrfCookie: async () => coldCsrf,
      fetch: async () => {
        coldFetchCalls += 1
        if (coldFetchCalls === 1) {
          coldCsrf = 'csrf-fresh-2'
          return { status: 403, url: `${ONEBOX_ORIGIN}/api`, text: async () => '' }
        }
        return okSpaces(200001, 'Alpha Team', 8, 'Member A')
      },
      sleep: async () => {}
    })
    expect(coldOpen).toEqual({
      ok: true,
      spaces: [{ spaceId: '200001', name: 'Alpha Team', memberCount: 8, ownerName: 'Member A' }],
      truncated: false
    })
    expect(coldFetchCalls).toBe(2)

    // Scenario 2: Stale cookie exists before open -> 401 -> warm-up -> delayed cookie commit -> retry succeeds.
    let staleCsrf = 'csrf-stale-old'
    let staleFetchCalls = 0
    const staleRecovered = await listTeamGroupSpaces({
      resolvePartition: async () => ({ partition: 'persist:w3-demo' }),
      warmSession: async () => ({ finalUrl: `${ONEBOX_ORIGIN}/` }),
      readCsrfCookie: async () => staleCsrf,
      fetch: async (_part, _url, init) => {
        staleFetchCalls += 1
        if (staleFetchCalls === 1) {
          return { status: 401, url: `${ONEBOX_ORIGIN}/api`, text: async () => '' }
        }
        if (staleFetchCalls === 2) {
          staleCsrf = 'csrf-delayed-new'
          return { status: 403, url: `${ONEBOX_ORIGIN}/api`, text: async () => '' }
        }
        expect(init?.headers?.csrftoken).toBe('csrf-delayed-new')
        return okSpaces(200002, 'Beta Team', 5, 'Member B')
      },
      sleep: async () => {}
    })
    expect(staleRecovered).toEqual({
      ok: true,
      spaces: [{ spaceId: '200002', name: 'Beta Team', memberCount: 5, ownerName: 'Member B' }],
      truncated: false
    })
    expect(staleFetchCalls).toBe(3)

    // Scenario 3: Real auth failures (w3-not-signed-in) still surface clearly.
    expect(
      await listTeamGroupSpaces({
        resolvePartition: async () => ({ failure: 'w3-not-signed-in' }),
        warmSession: async () => ({ finalUrl: `${ONEBOX_ORIGIN}/` }),
        readCsrfCookie: async () => null,
        fetch: async () => ({ status: 200, url: `${ONEBOX_ORIGIN}/api`, text: async () => '' }),
        sleep: async () => {}
      })
    ).toEqual({ ok: false, reason: 'w3-not-signed-in' })

    // Scenario 4: Persistent 401/403 WITH a valid non-null CSRF cookie must actually send HTTP requests
    // (not short-circuit on null cookie) and still return onebox-unauthorized.
    let persistentFetchCalls = 0
    const persistentUnauthorized = await listTeamGroupSpaces({
      resolvePartition: async () => ({ partition: 'persist:w3-demo' }),
      warmSession: async () => ({ finalUrl: `${ONEBOX_ORIGIN}/` }),
      readCsrfCookie: async () => 'csrf-present-but-rejected',
      fetch: async () => {
        persistentFetchCalls += 1
        return { status: 401, url: `${ONEBOX_ORIGIN}/api`, text: async () => '' }
      },
      sleep: async () => {}
    })
    expect(persistentFetchCalls).toBeGreaterThanOrEqual(2)
    expect(persistentUnauthorized).toEqual({ ok: false, reason: 'onebox-unauthorized' })
  })

  it('backfills placeholder host IDs asynchronously after forHostRefresh via contact detail and 47111 person search (M088)', async () => {
    const makeLink = (seed: number, host: string) =>
      encodePairingOffer({
        v: 2,
        endpoint: `wss://${host}.example/runtime`,
        publicKeyB64: Buffer.alloc(32, seed).toString('base64'),
        deviceToken: `tok-${host}`,
        accessMode: 'team-read'
      })
    const teamJson = makeTeamJson('1009', '2009', '', [
      { member_id: 'u001', name: 'Alice', identity_source: 'welink-cli' },
      { member_id: 'u004', orca_endpoint: makeLink(4, 'u004'), identity_source: 'welink-cli' },
      {
        member_id: 'w005',
        name: 'w005',
        orca_endpoint: makeLink(5, 'w005'),
        identity_source: 'welink-cli'
      }
    ])
    const commands: string[] = []
    mockColdReadCli({
      groupId: '1009',
      spaceId: '2009',
      teamJson,
      roster: asRoster(['u001', 'u004', 'w005']),
      contacts: asContacts({ u001: 'Alice', u004: 'Dave' }),
      personSearch: { w005: 'Eve' },
      onCommand: (cmd) => commands.push(cmd)
    })

    // 1. Host refresh main path stays non-blocking (skips contact detail & search person).
    const hostRead = await readTeamDirectory({
      route: {},
      groupId: '1009',
      spaceId: '2009',
      userDataPath: userDataDir,
      refresh: true,
      forHostRefresh: true
    })
    const synced = await syncTeamHosts(hostRead.directory.hosts, hostRead.currentMemberId, {
      userDataPath: userDataDir,
      holdDisconnected: () => {},
      invalidateTransport: () => {},
      removeStaleHost: async () => true
    })
    expect(commands).not.toContain('contact detail')
    expect(commands).not.toContain('search person')
    expect(synced.added).toBe(2)
    expect(synced.hostMembers?.map((m) => m.memberId)).toEqual(['u004', 'w005'])

    // 2. Async post-sync `resolveMemberName` (called by `publishTeamHostMembers`) resolves u004 via
    // batched `contact detail` and w005 via `47111`/unmatched fallback to `search person`, updating labels.
    commands.length = 0
    const [u004Name, w005Name] = await Promise.all([
      resolveMemberName('u004'),
      resolveMemberName('w005')
    ])
    expect([u004Name, w005Name]).toEqual(['Dave', 'Eve'])
    expect(commands.filter((c) => c === 'contact detail')).toHaveLength(1)
    expect(commands).toContain('search person')

    const labels = teamHostLabels(
      await listEnvironments(userDataDir),
      synced.hostMembers ?? [],
      new Map([
        ['u004', u004Name!],
        ['w005', w005Name!]
      ])
    )
    expect([...labels.values()].sort()).toEqual(['Dave', 'Eve'])

    // 3. Also verify pure `47111` batch response on an uncached W3 placeholder (`w006` -> `'Frank'`).
    _resetTeamDirectoryClientForTests()
    mockColdReadCli({
      groupId: '1009',
      spaceId: '2009',
      teamJson,
      contacts: [],
      contactCode: '47111',
      personSearch: { w006: 'Frank' }
    })
    expect(await resolveMemberName('w006', { route: {}, userDataPath: userDataDir })).toBe('Frank')
  })
})

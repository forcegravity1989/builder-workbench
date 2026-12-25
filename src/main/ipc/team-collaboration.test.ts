import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
import { invalidateCurrentMemberCache } from '../workbench/team-collaboration/team-membership-client'
import { readLocalWelinkCredentials } from '../workbench/team-collaboration/welink-credentials-reader'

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

function makeTeamJson(groupId: string, spaceId: string, projectName = 'alpha'): string {
  return `${JSON.stringify(
    {
      schema_version: 1,
      team_group_id: groupId,
      team_space_id: spaceId,
      identity_source: 'welink-cli',
      hosts: [{ member_id: 'u001', name: 'Alice', identity_source: 'welink-cli' }],
      projects: [{ repo_id: 'repo-1', name: projectName }]
    },
    null,
    2
  )}\n`
}

function md5Of(text: string): string {
  return createHash('md5').update(text, 'utf8').digest('hex')
}

function mockColdReadCli(args: {
  groupId: string
  spaceId: string
  fileId?: string
  folderId?: string
  memberAccount?: string
  teamJson: string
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
          members: [{ memberAccount: args.memberAccount ?? 'u001', memberType: 'TYPE_USER' }]
        }),
        stderr: ''
      }
    }
    if (sub === 'contact detail') {
      return {
        stdout: JSON.stringify({
          code: '0',
          users: [{ personAccount: 'u001', chineseName: 'Alice' }]
        }),
        stderr: ''
      }
    }
    if (sub === 'onebox node-search') {
      return {
        stdout: JSON.stringify({
          files: [
            {
              id: Number(fileId),
              name: 'team.json',
              parent: Number(folderId),
              md5: fileMd5,
              path: [{ id: Number(folderId), name: 'BW', parent: 0 }]
            }
          ],
          folders: [],
          limit: 100,
          offset: 0,
          totalCount: 1
        }),
        stderr: ''
      }
    }
    if (sub === 'onebox file-info') {
      return {
        stdout: JSON.stringify({
          id: Number(fileId),
          name: 'team.json',
          md5: fileMd5,
          parent: Number(folderId),
          modifiedAt: Date.now(),
          versions: 1
        }),
        stderr: ''
      }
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
      fresh: true,
      groupId: '1001',
      spaceId: '2001',
      userDataPath: userDataDir
    })
    await flushTeamCacheWritesForTests(userDataDir)
    expect(first.directory.projects[0]?.name).toBe('phoenix')
    expect(first.currentMemberId).toBe('u001')
    expect(commands.filter((cmd) => cmd === 'im query-group-member')).toHaveLength(1)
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

  it('refreshes changed OneBox files without querying members, even after profile expiry', async () => {
    const v1 = makeTeamJson('1002', '2002', 'v1-proj')
    const v2 = makeTeamJson('1002', '2002', 'v2-proj')
    const commands: string[] = []
    mockColdReadCli({
      groupId: '1002',
      spaceId: '2002',
      teamJson: v1,
      onCommand: (cmd) => commands.push(cmd)
    })

    const team = { route: {}, groupId: '1002', spaceId: '2002', userDataPath: userDataDir }
    await expect(readTeamDirectory(team)).rejects.toThrow(/选择对应的群/)
    expect(commands).toEqual([])
    await readTeamDirectory({ ...team, memberSessionId: 'setup' })
    expect(commands.filter((cmd) => cmd === 'im query-group-member')).toHaveLength(1)
    await flushTeamCacheWritesForTests(userDataDir)

    commands.length = 0
    mockColdReadCli({
      groupId: '1002',
      spaceId: '2002',
      teamJson: v2,
      onCommand: (cmd) => commands.push(cmd)
    })
    const refreshed = await readTeamDirectory({ ...team, refresh: true })
    expect(refreshed.directory.projects[0]?.name).toBe('v2-proj')
    expect(commands).toEqual(['onebox file-info', 'onebox file-download'])

    const baseNow = Date.now()
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow + MEMBERS_CACHE_TTL_MS + 1_000)
    try {
      _resetTeamDirectoryClientForTests()
      commands.length = 0
      await readTeamDirectory(team)
      await vi.waitFor(() => {
        expect(commands).toEqual(['onebox file-info'])
      })
      readCredsMock.mockResolvedValue({ memberId: 'u002', authenticated: true })
      await expect(readTeamDirectory(team)).rejects.toThrow(/选择对应的群/)
      expect(commands).toEqual(['onebox file-info'])
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('queries once per group per session across concurrent selections and switches, and honors 429 cooldown', async () => {
    const teamJson = makeTeamJson('1003', '2003', 'sf-proj')
    const team = { groupId: '1003', spaceId: '2003' }
    const other = { groupId: '1006', spaceId: '2006' }
    const select = { route: {}, userDataPath: userDataDir, memberSessionId: 'dialog-1' }
    const queriedGroups = () =>
      execLocalMock.mock.calls
        .map(([, args]) => args)
        .filter(Array.isArray)
        .filter(([cmd, sub]) => cmd === 'im' && sub === 'query-group-member')
        .map((args) => args[args.indexOf('--group-id') + 1])
    let concurrentRefresh: ReturnType<typeof readTeamDirectory> | undefined
    mockColdReadCli({
      ...team,
      teamJson,
      onCommand: (cmd) => {
        if (cmd === 'im query-group-member') {
          concurrentRefresh = readTeamDirectory({
            ...team,
            route: {},
            userDataPath: userDataDir,
            refresh: true
          })
        }
      }
    })

    const [a, b, c] = await Promise.all([
      readTeamDirectory({ ...select, ...team }),
      readTeamDirectory({ ...select, ...team }),
      readTeamDirectory({ ...select, ...team })
    ])
    await flushTeamCacheWritesForTests(userDataDir)
    expect(queriedGroups()).toEqual(['1003'])
    expect(await concurrentRefresh).toBe(a)
    expect(a.directory.projects[0]?.name).toBe('sf-proj')
    expect(b.directory.projects[0]?.name).toBe('sf-proj')
    expect(c.directory.projects[0]?.name).toBe('sf-proj')
    mockColdReadCli({ ...other, teamJson: makeTeamJson(other.groupId, other.spaceId) })
    await readTeamDirectory({ ...select, ...other, fresh: true })
    mockColdReadCli({ ...team, teamJson })
    await readTeamDirectory({ ...select, ...team, fresh: true })
    expect(queriedGroups()).toEqual(['1003', '1006'])
    await readTeamDirectory({ ...select, ...team, memberSessionId: 'dialog-2' })
    expect(queriedGroups()).toEqual(['1003', '1006', '1003'])

    // During active 429 circuit-breaker cooldown, stale read returns cached entry with 0 CLI calls.
    _resetWelinkCliPacingForTests(5_500, 1_400, 6_000, 0)
    const baseNow = Date.now()
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow + DIRECTORY_FRESH_TTL_MS + 1_000)
    try {
      notifyWelinkRateLimit()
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

  it('reuses the verified folder and snapshot for writes but rejects switched accounts and former members', async () => {
    const teamJson = makeTeamJson('1004', '2004', 'before-write')
    mockColdReadCli({ groupId: '1004', spaceId: '2004', fileId: '2', folderId: '1', teamJson })
    await readTeamDirectory({
      route: {},
      memberSessionId: 'setup',
      groupId: '1004',
      spaceId: '2004',
      userDataPath: userDataDir
    })
    await flushTeamCacheWritesForTests(userDataDir)

    const newcomer = { member_id: 'u003', host_id: 'host3' }
    const changed = JSON.parse(teamJson)
    changed.hosts.push(newcomer)
    mockColdReadCli({ groupId: '1004', spaceId: '2004', teamJson: JSON.stringify(changed) })
    const refresh = {
      route: {},
      groupId: '1004',
      spaceId: '2004',
      userDataPath: userDataDir,
      refresh: true
    }
    await readTeamDirectory(refresh)
    const latest = await readTeamDirectory(refresh)
    expect(latest.directory.hosts.map((host) => host.member_id)).toEqual(['u001'])
    const writeCommands: string[] = []
    execLocalMock.mockImplementation(async (_bin: string, cliArgs: string[]) => {
      writeCommands.push(cliArgs.join(' '))
      const sub = cliArgs.slice(0, 2).join(' ')
      if (sub === 'onebox folder-list') {
        return {
          stdout: JSON.stringify({
            files: [{ id: 2, name: 'team.json' }],
            folders: [],
            limit: 20,
            offset: 0,
            totalCount: 1
          }),
          stderr: ''
        }
      }
      if (sub === 'onebox file-upload') {
        const uploadPath = cliArgs.at(-1)
        if (!uploadPath) {
          throw new Error('Missing upload path')
        }
        const sent = JSON.parse(await readFile(uploadPath, 'utf8'))
        expect(sent.hosts).toContainEqual(expect.objectContaining(newcomer))
        return { stdout: 'Upload completed!\nFile ID: 3\n', stderr: '' }
      }
      if (sub === 'onebox file-remove') {
        return { stdout: 'ok', stderr: '' }
      }
      throw new Error(`Unexpected write CLI call: ${cliArgs.join(' ')}`)
    })

    const nextDir = {
      ...latest.directory,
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

    const saveDraft = () =>
      writeTeamDirectory({
        route: {},
        directory: nextDir,
        userDataPath: userDataDir,
        baseFileId: '3'
      })
    readCredsMock.mockResolvedValue({ memberId: 'u002', authenticated: true })
    await expect(saveDraft()).rejects.toThrow(/选择对应的群/)
    expect(execLocalMock).not.toHaveBeenCalled()

    // On reopening, the previous writer is absent from the roster even though team.json still lists them.
    readCredsMock.mockResolvedValue({ memberId: 'u001', authenticated: true })
    const team = { groupId: '1004', spaceId: '2004' }
    mockColdReadCli({ ...team, fileId: '3', memberAccount: 'u002', teamJson })
    const readArgs = { ...team, route: {}, userDataPath: userDataDir }
    await expect(readTeamDirectory({ ...readArgs, memberSessionId: 'reopen' })).rejects.toThrow(
      'TEAM_DIRECTORY_MEMBER_NOT_MATCHED'
    )
    await flushTeamCacheWritesForTests(userDataDir)
    _resetTeamDirectoryClientForTests()
    _resetTeamCacheMemoryForTests()
    execLocalMock.mockClear()
    await expect(readTeamDirectory(readArgs)).rejects.toThrow(/选择对应的群/)
    await expect(saveDraft()).rejects.toThrow(/选择对应的群/)
    expect(execLocalMock).not.toHaveBeenCalled()
  })

  it('propagates member auth and rate-limit failures without retries or queued OneBox calls', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    for (const category of ['auth', 'rate-limit'] as const) {
      _resetWelinkCliPacingForTests(5_500, 1_400, 6_000, 0)
      const startedCommands: string[] = []
      execLocalMock.mockImplementation(async (_bin: string, cliArgs: string[]) => {
        const sub = cliArgs.slice(0, 2).join(' ')
        startedCommands.push(sub)
        if (sub === 'im query-group-member') {
          throw new WelinkReportError(category, category === 'auth' ? 'token expired' : '429')
        }
        return { stdout: '{}', stderr: '' }
      })

      const pending = readTeamDirectory({
        route: {},
        memberSessionId: 'setup',
        groupId: '1005',
        spaceId: '2005'
      })
      const assertion = expect(pending).rejects.toMatchObject({ category })
      await vi.advanceTimersByTimeAsync(25_000)
      await assertion
      expect(startedCommands).toEqual(['im query-group-member'])
    }
  })

  it('warms in-memory snapshot on fresh bind/switch reads and writeTeamDirectory without waiting for background disk flush', async () => {
    const teamJson = makeTeamJson('1006', '2006', 'initial')
    mockColdReadCli({ groupId: '1006', spaceId: '2006', teamJson })

    const bound = await readTeamDirectory({
      route: {},
      groupId: '1006',
      spaceId: '2006',
      userDataPath: userDataDir,
      fresh: true
    })
    expect(bound.directory.projects[0]?.name).toBe('initial')

    // Immediate post-bind read (e.g. syncHosts / ProjectWallPage) must hit memory snapshot with 0 CLI calls.
    execLocalMock.mockReset()
    const afterBind = await readTeamDirectory({
      route: {},
      groupId: '1006',
      spaceId: '2006',
      userDataPath: userDataDir
    })
    expect(afterBind.directory.projects[0]?.name).toBe('initial')
    expect(execLocalMock).not.toHaveBeenCalled()

    // Write an updated directory, then read immediately without calling flushTeamCacheWritesForTests.
    execLocalMock.mockImplementation(async (_bin: string, cliArgs: string[]) => {
      const sub = cliArgs.slice(0, 2).join(' ')
      if (sub === 'onebox folder-list') {
        return {
          stdout: JSON.stringify({
            files: [{ id: 2, name: 'team.json' }],
            folders: [],
            limit: 20,
            offset: 0,
            totalCount: 1
          }),
          stderr: ''
        }
      }
      if (sub === 'onebox file-upload') {
        return { stdout: 'Upload completed!\nFile ID: 4\n', stderr: '' }
      }
      if (sub === 'onebox file-remove') {
        return { stdout: 'ok', stderr: '' }
      }
      throw new Error(`Unexpected write CLI call: ${cliArgs.join(' ')}`)
    })

    const updatedDir = {
      ...bound.directory,
      projects: [{ repo_id: 'repo-9', name: 'saved-now' }]
    }
    await writeTeamDirectory({
      route: {},
      directory: updatedDir,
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
})

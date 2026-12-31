import {
  execLocalMock,
  makeTeamJson,
  md5Of,
  mockColdReadCli,
  readCredsMock,
  setupTeamCollaborationTest
} from './team-collaboration.test-fixture'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  _resetWelinkCliPacingForTests,
  notifyWelinkRateLimit
} from '../workbench/reporting/welink-cli-pacing'
import { WelinkReportError } from '../workbench/reporting/welink-onebox-client'
import {
  _resetTeamCacheMemoryForTests,
  DIRECTORY_FRESH_TTL_MS,
  flushTeamCacheWritesForTests,
  MEMBERS_CACHE_TTL_MS,
  TEAM_CACHE_FILE_NAME
} from '../workbench/team-collaboration/team-directory-cache'
import {
  _resetTeamDirectoryClientForTests,
  readTeamDirectory,
  writeTeamDirectory
} from '../workbench/team-collaboration/team-directory-client'
import { resolveMemberName } from '../workbench/team-collaboration/team-membership-client'
import {
  findGroupSpace,
  listTeamGroupSpaces,
  ONEBOX_ORIGIN,
  SSO_LOGIN_MARKER
} from '../workbench/team-collaboration/onebox-group-space-client'
import { readLocalWelinkCredentials } from '../workbench/team-collaboration/welink-credentials-reader'

describe('WeLink P0+P1 team sync architecture', () => {
  const fixture = setupTeamCollaborationTest()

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
      userDataPath: fixture.userDataDir
    })
    await flushTeamCacheWritesForTests(fixture.userDataDir)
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
      userDataPath: fixture.userDataDir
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
        userDataPath: fixture.userDataDir
      })
      expect(staleHit.directory.projects[0]?.name).toBe('phoenix')
      // Wait for background single-flight refresh to settle.
      await vi.waitFor(() => {
        expect(commands).toEqual(['onebox file-info'])
      })
      await flushTeamCacheWritesForTests(fixture.userDataDir)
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

    const team = { route: {}, groupId: '1002', spaceId: '2002', userDataPath: fixture.userDataDir }
    await expect(readTeamDirectory(team)).rejects.toThrow(/选择对应的群/)
    expect(commands).toEqual([])
    await readTeamDirectory({ ...team, memberSessionId: 'setup' })
    expect(commands.filter((cmd) => cmd === 'im query-group-member')).toHaveLength(1)
    await flushTeamCacheWritesForTests(fixture.userDataDir)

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

  it('checks current members on host refresh without fetching profiles, then fills missing names on demand', async () => {
    const team = { route: {}, groupId: '1009', spaceId: '2009', userDataPath: fixture.userDataDir }
    const original = makeTeamJson(team.groupId, team.spaceId)
    const teamJson = JSON.stringify({
      ...JSON.parse(original),
      hosts: [
        { member_id: 'u001', name: 'Alice', identity_source: 'welink-cli' },
        { member_id: 'u003', name: 'Carol', identity_source: 'welink-cli' },
        { member_id: 'w005', name: 'w005', identity_source: 'welink-cli' }
      ]
    })
    const commands: string[] = []
    const capture = (cmd: string) => commands.push(cmd)
    mockColdReadCli({ ...team, teamJson: original, roster: ['u001', 'u002'], onCommand: capture })
    await readTeamDirectory({ ...team, memberSessionId: 'initial' })

    commands.length = 0
    mockColdReadCli({
      ...team,
      teamJson,
      roster: ['u001', 'u003', 'w005'],
      personSearch: { w005: 'Eve' },
      onCommand: capture
    })
    const hostRefresh = { ...team, refresh: true, forHostRefresh: true }
    const [hosts, simultaneous] = await Promise.all([
      readTeamDirectory(hostRefresh),
      readTeamDirectory(hostRefresh)
    ])
    expect(simultaneous).toBe(hosts)
    expect(commands).toEqual(['im query-group-member', 'onebox file-info', 'onebox file-download'])
    expect(hosts.directory.hosts.map(({ name }) => name)).toEqual(['Alice', 'Carol', 'w005'])

    commands.length = 0
    expect(await resolveMemberName('w005', team)).toBe('Eve')
    expect(commands).toEqual(['contact detail', 'search person'])

    commands.length = 0
    const settings = await readTeamDirectory(team)
    expect(settings.directory.hosts.find(({ member_id }) => member_id === 'w005')?.name).toBe('Eve')
    expect(commands).toEqual(['onebox file-info', 'contact detail'])
  })

  it('queries once per group per session across concurrent selections and switches, and honors 429 cooldown', async () => {
    const teamJson = makeTeamJson('1003', '2003', 'sf-proj')
    const team = { groupId: '1003', spaceId: '2003' }
    const other = { groupId: '1006', spaceId: '2006' }
    const select = { route: {}, userDataPath: fixture.userDataDir, memberSessionId: 'dialog-1' }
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
            userDataPath: fixture.userDataDir,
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
    await flushTeamCacheWritesForTests(fixture.userDataDir)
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
    const openedAt = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(openedAt + 30_000)
    try {
      await readTeamDirectory({ ...select, ...team, memberSessionId: 'dialog-2' })
      expect(queriedGroups()).toEqual(['1003', '1006'])
      clock.mockReturnValue(openedAt + 61_000)
      await readTeamDirectory({ ...select, ...team, memberSessionId: 'dialog-3' })
      expect(queriedGroups()).toEqual(['1003', '1006', '1003'])
    } finally {
      clock.mockRestore()
    }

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
        userDataPath: fixture.userDataDir
      })
      expect(degraded.directory.projects[0]?.name).toBe('sf-proj')
      expect(execLocalMock).not.toHaveBeenCalled()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('reads credentials.json directly without spawning CLI and falls back gracefully when corrupt', async () => {
    const credsPath = join(fixture.userDataDir, 'credentials.json')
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

  it('downloads by verified ID but rejects switched accounts and former members', async () => {
    const teamJson = makeTeamJson('1004', '2004', 'before-write')
    mockColdReadCli({ groupId: '1004', spaceId: '2004', fileId: '2', folderId: '1', teamJson })
    await readTeamDirectory({
      route: {},
      memberSessionId: 'setup',
      groupId: '1004',
      spaceId: '2004',
      userDataPath: fixture.userDataDir
    })
    await flushTeamCacheWritesForTests(fixture.userDataDir)

    const newcomer = { member_id: 'u003', host_id: 'host3' }
    const changed = JSON.parse(teamJson)
    changed.futureField = 'opaque-data'
    changed.hosts.push(newcomer)
    mockColdReadCli({ groupId: '1004', spaceId: '2004', teamJson: JSON.stringify(changed) })
    const refresh = {
      route: {},
      groupId: '1004',
      spaceId: '2004',
      userDataPath: fixture.userDataDir,
      refresh: true
    }
    await readTeamDirectory(refresh)
    const latest = await readTeamDirectory(refresh)
    expect(latest.directory.hosts.map((host) => host.member_id)).toEqual(['u001'])
    const writeCommands: string[] = []
    mockColdReadCli({
      groupId: '1004',
      spaceId: '2004',
      teamJson: JSON.stringify(changed),
      uploadFileId: '3',
      onCommand: (command) => writeCommands.push(command),
      onUpload: (serialized) => {
        expect(JSON.parse(serialized).hosts).toContainEqual(expect.objectContaining(newcomer))
        expect(JSON.parse(serialized).futureField).toBe('opaque-data')
      }
    })

    const nextDir = {
      ...latest.directory,
      projects: [
        ...latest.directory.projects,
        {
          repo_id: 'repo-2',
          name: 'after-write',
          source: { member_id: 'u001', local_repo_id: 'repo-2' }
        }
      ]
    }
    const written = await writeTeamDirectory({
      route: {},
      directory: nextDir,
      userDataPath: fixture.userDataDir,
      baseFileId: '2',
      baseDirectory: latest.directory,
      memberId: 'u001'
    })
    await flushTeamCacheWritesForTests(fixture.userDataDir)
    expect(written.fileId).toBe('3')
    expect(written.directory.projects).toEqual(nextDir.projects)
    expect(await readFile(join(fixture.userDataDir, TEAM_CACHE_FILE_NAME), 'utf8')).not.toContain(
      'opaque-data'
    )
    expect(writeCommands).toEqual([
      'onebox folder-list',
      'onebox file-download',
      'onebox folder-list',
      'onebox file-upload',
      'onebox folder-list'
    ])
    const folderLists = execLocalMock.mock.calls.filter(([, args]) => args[1] === 'folder-list')
    expect(folderLists[0][1]).toContain('0')
    for (const [, args] of folderLists.slice(1)) {
      expect(args[args.indexOf('--folder-id') + 1]).toBe('1')
    }

    // Subsequent read hits updated Disk SWR immediately with 0 CLI calls.
    execLocalMock.mockReset()
    const afterWrite = await readTeamDirectory({
      route: {},
      groupId: '1004',
      spaceId: '2004',
      userDataPath: fixture.userDataDir
    })
    expect(afterWrite.directory.projects.find(({ repo_id }) => repo_id === 'repo-2')?.name).toBe(
      'after-write'
    )
    expect(execLocalMock).not.toHaveBeenCalled()

    const saveDraft = () =>
      writeTeamDirectory({
        route: {},
        directory: nextDir,
        userDataPath: fixture.userDataDir,
        baseFileId: '3',
        baseDirectory: written.directory,
        memberId: 'u001'
      })
    readCredsMock.mockResolvedValue({ memberId: 'u002', authenticated: true })
    await expect(saveDraft()).rejects.toThrow(/选择对应的群/)
    expect(execLocalMock).not.toHaveBeenCalled()

    // On reopening, the previous writer is absent from the roster even though team.json still lists them.
    readCredsMock.mockResolvedValue({ memberId: 'u001', authenticated: true })
    const team = { groupId: '1004', spaceId: '2004' }
    mockColdReadCli({ ...team, fileId: '3', memberAccount: 'u002', teamJson })
    const readArgs = { ...team, route: {}, userDataPath: fixture.userDataDir }
    await expect(readTeamDirectory({ ...readArgs, memberSessionId: 'reopen' })).rejects.toThrow(
      'TEAM_DIRECTORY_MEMBER_NOT_MATCHED'
    )
    await flushTeamCacheWritesForTests(fixture.userDataDir)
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

  it('seeds in-memory snapshot on fresh bind reads and skips member queries on skipMembersRefresh readback (#1296)', async () => {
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
      userDataPath: fixture.userDataDir,
      fresh: true
    })
    expect(bound.directory.projects[0]?.name).toBe('bind-once')

    // Immediate post-bind sync read hits the seeded in-memory snapshot with 0 extra CLI calls.
    commands.length = 0
    const followUp = await readTeamDirectory({
      route: {},
      groupId: '1006',
      spaceId: '2006',
      userDataPath: fixture.userDataDir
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
      userDataPath: fixture.userDataDir,
      refresh: true,
      skipMembersRefresh: true
    })
    expect(confirmed.directory.projects[0]?.name).toBe('bind-once')
    expect(commands).not.toContain('im query-group-member')
    expect(commands).not.toContain('contact detail')
    expect(commands).toContain('onebox file-info')
  })

  it('survives two consecutive 429 rate-limit cooldowns automatically without failing early (#1296)', async () => {
    _resetWelinkCliPacingForTests(5_500, 1_400, 6_000, 0)
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const teamJson = makeTeamJson('1007', '2007', 'auto-recovered')
    let memberAttempts = 0,
      searchAttempts = 0
    execLocalMock.mockImplementation(async (_bin: string, cliArgs: string[]) => {
      const sub = cliArgs.slice(0, 2).join(' ')
      if (sub === 'im query-group-member') {
        memberAttempts += 1
        return {
          stdout: JSON.stringify({
            members: [{ memberAccount: 'u001', memberType: 'TYPE_USER' }]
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
        if (++searchAttempts <= 2) {
          throw new WelinkReportError('rate-limit', 'Error: status 429 Frequency Control')
        }
        return {
          stdout: JSON.stringify({
            files: [
              {
                id: 2,
                name: 'team.json',
                parent: 1,
                md5: md5Of(teamJson),
                path: [{ id: 1, name: 'BW', parent: 0 }]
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
      if (sub === 'onebox file-download') {
        const outIdx = cliArgs.indexOf('--output')
        await writeFile(join(cliArgs[outIdx + 1], 'team.json'), teamJson, 'utf8')
        return { stdout: 'Download completed!', stderr: '' }
      }
      throw new Error(`Unexpected CLI call: ${cliArgs.join(' ')}`)
    })

    const pending = readTeamDirectory({
      route: {},
      memberSessionId: 'select-1007',
      groupId: '1007',
      spaceId: '2007',
      userDataPath: fixture.userDataDir
    })
    // Advance in steps so real fs I/O (cache read/write & temp file download) settles between fake timers.
    let settled = false
    void pending.finally(() => {
      settled = true
    })
    for (let i = 0; i < 20 && !settled; i += 1) {
      await vi.advanceTimersByTimeAsync(2_000)
    }
    const result = await pending
    expect(memberAttempts).toBe(1)
    expect(searchAttempts).toBe(3)
    expect(result.directory.projects[0]?.name).toBe('auto-recovered')
  })

  it('rejects cold writes and ordinary reads until a selection confirms identity', async () => {
    const nextDir = {
      schema_version: 1 as const,
      team_group_id: '1008',
      team_space_id: '2008',
      identity_source: 'welink-cli' as const,
      hosts: [{ member_id: 'u001', name: 'Alice', identity_source: 'welink-cli' as const }],
      projects: [{ repo_id: 'repo-8', name: 'cold-write-proj' }]
    }
    await expect(
      writeTeamDirectory({
        route: {},
        directory: nextDir,
        userDataPath: fixture.userDataDir,
        baseFileId: null,
        baseDirectory: nextDir,
        memberId: 'u001'
      })
    ).rejects.toThrow('确认成员身份')
    await expect(
      readTeamDirectory({
        route: {},
        groupId: '1008',
        spaceId: '2008',
        userDataPath: fixture.userDataDir,
        refresh: false
      })
    ).rejects.toThrow('确认成员身份')
    expect(execLocalMock).not.toHaveBeenCalled()
    const teamJson = makeTeamJson('1008', '2008', 'cold-write-proj')
    mockColdReadCli({ groupId: '1008', spaceId: '2008', fileId: '88', folderId: '1', teamJson })
    const readBack = await readTeamDirectory({
      route: {},
      groupId: '1008',
      spaceId: '2008',
      memberSessionId: 'select-1008',
      userDataPath: fixture.userDataDir,
      refresh: false
    })
    expect(readBack.currentMemberId).toBe('u001')
    expect(readBack.directory.projects[0]?.name).toBe('cold-write-proj')
  })

  it('Item ③: covers cold first open, stale-cookie delayed update, real signed-out states, and persistent 401/403 with actual HTTP requests', async () => {
    const content = [{ id: '200001', name: 'Alpha' }]
    const delays: number[] = []
    const calls: string[] = []
    let throttled = false
    const lookup = (id: string, signedIn = true) =>
      findGroupSpace(
        {
          resolvePartition: async () =>
            signedIn ? { partition: 'persist:w3-demo' } : { failure: 'w3-not-signed-in' },
          warmSession: async () => ({ finalUrl: ONEBOX_ORIGIN }),
          readCsrfCookie: async () => 'csrf',
          sleep: async (ms) => {
            delays.push(ms)
          },
          fetch: async (_partition, url) => {
            const team = new URL(url).searchParams.get('teamId')
            if (team) {
              calls.push(team)
            }
            const value = team === '200002' ? '100002' : '100001'
            const extendedAttributes = team === '200003' ? [] : [{ name: 'customId', value }]
            return {
              status: team && throttled ? 429 : 200,
              url,
              text: async () =>
                JSON.stringify({ data: team ? { extendedAttributes } : { content } })
            }
          }
        },
        id,
        'Alpha'
      )
    expect(await lookup('100001')).toEqual({ ok: true, spaceId: '200001' })
    expect(await lookup('100002')).toEqual({ ok: false, reason: 'SPACE_NOT_VISIBLE' })
    expect(await lookup('100001', false)).toEqual({ ok: false, reason: 'w3-not-signed-in' })
    content.push({ id: '200002', name: 'Alpha' })
    content.unshift({ id: '200003', name: 'Different' })
    calls.length = 0
    expect(await lookup('100002')).toEqual({ ok: true, spaceId: '200002' })
    expect(calls).toEqual(['200001', '200002'])
    content[2].name = 'Renamed'
    calls.length = 0
    expect(await lookup('100002')).toEqual({ ok: true, spaceId: '200002' })
    expect(calls).toEqual(['200001', '200003', '200002'])
    expect(await lookup('100003')).toEqual({ ok: false, reason: 'SPACE_NOT_VISIBLE' })
    expect(delays).toContain(350)
    throttled = true
    delays.length = 0
    expect(await lookup('100002')).toEqual({ ok: false, reason: 'rate-limit' })
    expect(delays).toEqual([1000, 2000, 4000])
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
        return {
          status: 200,
          url: `${ONEBOX_ORIGIN}/api`,
          text: async () =>
            JSON.stringify({
              data: {
                content: [
                  { id: 200001, name: 'Alpha Team', curNumbers: 8, ownedByUserName: 'Member A' }
                ]
              }
            })
        }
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
        return {
          status: 200,
          url: `${ONEBOX_ORIGIN}/api`,
          text: async () =>
            JSON.stringify({
              data: {
                content: [
                  { id: 200002, name: 'Beta Team', curNumbers: 5, ownedByUserName: 'Member B' }
                ]
              }
            })
        }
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

  it('warms in-memory snapshot on fresh bind/switch reads and writeTeamDirectory without waiting for background disk flush', async () => {
    const teamJson = makeTeamJson('1006', '2006', 'initial')
    mockColdReadCli({ groupId: '1006', spaceId: '2006', teamJson })

    const bound = await readTeamDirectory({
      route: {},
      groupId: '1006',
      spaceId: '2006',
      userDataPath: fixture.userDataDir,
      fresh: true
    })
    expect(bound.directory.projects[0]?.name).toBe('initial')

    // Immediate post-bind read (e.g. syncHosts / ProjectWallPage) must hit memory snapshot with 0 CLI calls.
    execLocalMock.mockReset()
    const afterBind = await readTeamDirectory({
      route: {},
      groupId: '1006',
      spaceId: '2006',
      userDataPath: fixture.userDataDir
    })
    expect(afterBind.directory.projects[0]?.name).toBe('initial')
    expect(execLocalMock).not.toHaveBeenCalled()

    // Write an updated directory, then read immediately without calling flushTeamCacheWritesForTests.
    const commands: string[] = []
    mockColdReadCli({
      groupId: '1006',
      spaceId: '2006',
      teamJson,
      uploadFileId: '4',
      onCommand: (command) => commands.push(command),
      omitListingMd5: true
    })

    const updatedDir = {
      ...bound.directory,
      projects: [
        ...bound.directory.projects,
        {
          repo_id: 'repo-9',
          name: 'saved-now',
          source: { member_id: 'u001', local_repo_id: 'repo-9' }
        }
      ]
    }
    await writeTeamDirectory({
      route: {},
      directory: updatedDir,
      userDataPath: fixture.userDataDir,
      baseFileId: '2',
      baseDirectory: bound.directory,
      memberId: 'u001'
    })

    expect(commands).toHaveLength(7)
    expect(commands.filter((command) => command === 'onebox file-download')).toHaveLength(3)
    execLocalMock.mockReset()
    const immediateAfterWrite = await readTeamDirectory({
      route: {},
      groupId: '1006',
      spaceId: '2006',
      userDataPath: fixture.userDataDir
    })
    expect(
      immediateAfterWrite.directory.projects.find(({ repo_id }) => repo_id === 'repo-9')?.name
    ).toBe('saved-now')
    expect(immediateAfterWrite.fileId).toBe('4')
    expect(execLocalMock).not.toHaveBeenCalled()
  })
})

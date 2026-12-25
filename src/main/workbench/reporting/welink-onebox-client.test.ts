import { describe, expect, it, vi } from 'vitest'
import type * as PreflightCommandExec from '../../ipc/preflight/preflight-command-exec'
import { _resetWelinkCliPacingForTests, isWelinkRateLimitCooldownActive } from './welink-cli-pacing'
import {
  _setLocalWelinkCliBinaryCacheForTests,
  probeWindowsWelinkCliExe,
  resolveFastWelinkRoute
} from './welink-cli-executable'
import {
  classifyWelinkErrorText,
  downloadOneboxFile,
  ensureReportFolder,
  parseFirstJsonObject,
  parseFolderListing,
  parseUploadedFileId,
  removeReportFile,
  shouldRetryWelinkFailure,
  uploadReportFile,
  WelinkReportError
} from './welink-onebox-client'
import { parseOneboxFileInfo, parseTeamDirectorySearchResult } from './welink-onebox-metadata'

const { execLocalMock } = vi.hoisted(() => ({ execLocalMock: vi.fn() }))

vi.mock('../../ipc/preflight/preflight-command-exec', async (importOriginal) => {
  const actual = await importOriginal<typeof PreflightCommandExec>()
  return { ...actual, execLocalPreflightCommandOrThrow: execLocalMock }
})

describe('welink onebox output protocol', () => {
  it('uses the CLI folder pagination and upload protocol without confusing parent flags', async () => {
    _setLocalWelinkCliBinaryCacheForTests(null)
    // This case walks the protocol end to end, so it issues more CLI calls than
    // the gateway window allows. They are mocked and never reach OneBox, so
    // pacing is switched off here and asserted separately below.
    _resetWelinkCliPacingForTests(0)

    // P1: Windows direct welink-cli.exe probing & fallback
    await expect(
      probeWindowsWelinkCliExe(
        { PATH: 'C:\\npm', APPDATA: 'C:\\Users\\test\\AppData\\Roaming' },
        (p) =>
          p.endsWith('welink-cli.cmd') ||
          (p.includes('node_modules') && p.endsWith('welink-cli.exe'))
      )
    ).resolves.toMatch(/node_modules[\\/]@welink[\\/]welink-cli[\\/]welink-cli\.exe$/)
    await expect(probeWindowsWelinkCliExe({ PATH: 'C:\\empty' }, () => false)).resolves.toBeNull()
    _setLocalWelinkCliBinaryCacheForTests('C:\\npm\\welink-cli.exe')
    const fallbackSpy = vi.fn(async () => ({ wslDistro: 'Ubuntu' }))
    if (process.platform === 'win32') {
      await expect(resolveFastWelinkRoute(fallbackSpy)).resolves.toEqual({})
      expect(fallbackSpy).not.toHaveBeenCalled()
    }
    _setLocalWelinkCliBinaryCacheForTests(null)
    if (process.platform === 'win32') {
      await expect(resolveFastWelinkRoute(fallbackSpy)).resolves.toEqual({ wslDistro: 'Ubuntu' })
      expect(fallbackSpy).toHaveBeenCalledTimes(1)
    }

    // P1: file-info & node-search --with-path metadata parsing
    expect(
      parseOneboxFileInfo({
        id: 2,
        name: 'team.json',
        md5: '4de0696944c95eef90850924060d9328',
        modifiedAt: 1797922080000,
        parent: 1,
        versions: 3
      })
    ).toEqual({
      id: '2',
      name: 'team.json',
      md5: '4de0696944c95eef90850924060d9328',
      modifiedAt: 1797922080000,
      parent: '1',
      versions: 3
    })
    expect(
      parseTeamDirectorySearchResult(
        {
          files: [
            {
              id: 99,
              name: 'team.json',
              parent: 50,
              md5: 'wrong-folder',
              path: [{ id: 50, name: 'Other', parent: 0 }]
            },
            {
              id: 2,
              name: 'team.json',
              parent: 1,
              md5: 'abc123',
              path: [{ id: 1, name: 'BW', parent: 0 }]
            }
          ]
        },
        'team.json',
        'BW'
      )
    ).toEqual({ id: '2', name: 'team.json', md5: 'abc123', folderId: '1' })
    // Exact shape from the field research (调研 §2): trailing `File ID:` line.
    const uploadStdout = [
      'Computing file MD5...',
      'File: workbench-feedback-x.md',
      'Size: 123 bytes',
      'MD5: abc',
      'Requesting upload URL...',
      'Uploading file...',
      'Upload completed!',
      'File ID: 9007199254740993'
    ].join('\n')
    expect(parseUploadedFileId(uploadStdout)).toBe('9007199254740993')
    // Same-content dedupe skips the upload step but still prints the id.
    expect(parseUploadedFileId('MD5 matched an existing file.\nFile ID: 42\n')).toBe('42')
    expect(parseUploadedFileId('Upload completed!\n')).toBeNull()

    const listing = parseFirstJsonObject(
      'Loading...\n{"files":[{"id":7,"name":"a.md"}],"folders":[{"id":3,"name":"Workbench 上报"}],"totalCount":1}\n'
    )
    expect(parseFolderListing(listing)).toEqual({
      folders: [{ id: '3', name: 'Workbench 上报' }]
    })
    // Retain exact IDs across the CLI's folder field names.
    expect(
      parseFolderListing(
        parseFirstJsonObject('{"folders":[{"folderId":9,"folderName":"Workbench 上报"}]}')
      )
    ).toEqual({ folders: [{ id: '9', name: 'Workbench 上报' }] })
    expect(
      parseFolderListing({
        folders: [{ id: '9007199254740993', name: 'exact string ID' }]
      })
    ).toEqual({ folders: [{ id: '9007199254740993', name: 'exact string ID' }] })
    for (const id of [9_007_199_254_740_992, 1.5, undefined]) {
      expect(() => parseFolderListing({ folders: [{ id, name: 'Workbench 上报' }] })).toThrow(
        WelinkReportError
      )
    }
    expect(parseFirstJsonObject('no json here')).toBeNull()

    execLocalMock.mockReset()
    execLocalMock
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          files: Array.from({ length: 20 }, (_, id) => ({ id, name: `${id}.md` })),
          folders: [],
          limit: 20,
          offset: 0,
          totalCount: 21
        }),
        stderr: ''
      })
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          files: [],
          folders: [{ id: 3, name: 'Workbench 上报' }],
          limit: 20,
          offset: 20,
          totalCount: 21
        }),
        stderr: ''
      })
    await expect(ensureReportFolder({}, '12345')).resolves.toBe('3')
    expect(execLocalMock).toHaveBeenNthCalledWith(
      1,
      'welink-cli',
      [
        'onebox',
        'folder-list',
        '--space-id',
        '12345',
        '--folder-id',
        '0',
        '--limit',
        '20',
        '--offset',
        '0'
      ],
      { timeoutMs: 30_000 }
    )
    expect(execLocalMock).toHaveBeenNthCalledWith(
      2,
      'welink-cli',
      [
        'onebox',
        'folder-list',
        '--space-id',
        '12345',
        '--folder-id',
        '0',
        '--limit',
        '20',
        '--offset',
        '20'
      ],
      { timeoutMs: 30_000 }
    )
    await expect(ensureReportFolder({}, '12345')).resolves.toBe('3')
    expect(execLocalMock).toHaveBeenCalledTimes(2)

    execLocalMock
      .mockResolvedValueOnce({
        stdout: '{"files":[],"folders":[],"limit":20,"offset":0,"totalCount":0}',
        stderr: ''
      })
      .mockResolvedValueOnce({ stdout: '{"id":55}', stderr: '' })
    await expect(ensureReportFolder({}, '12345', 'Workbench 遥测')).resolves.toBe('55')
    expect(execLocalMock).toHaveBeenLastCalledWith(
      'welink-cli',
      ['onebox', 'folder-new', '--space-id', '12345', '--parent', '0', '--name', 'Workbench 遥测'],
      { timeoutMs: 30_000 }
    )

    execLocalMock.mockResolvedValueOnce({ stdout: uploadStdout, stderr: '' })
    await expect(
      uploadReportFile({}, '12345', '55', '/tmp/report file.md', 'report file.md')
    ).resolves.toBe('9007199254740993')
    expect(execLocalMock).toHaveBeenLastCalledWith(
      'welink-cli',
      ['onebox', 'file-upload', '--space-id', '12345', '--parent', '55', '/tmp/report file.md'],
      { timeoutMs: 90_000 }
    )

    execLocalMock.mockResolvedValueOnce({ stdout: '{"unexpected":true}', stderr: '' })
    await expect(ensureReportFolder({}, 'bad-page')).rejects.toMatchObject({
      category: 'cli-incompatible'
    })
    expect(execLocalMock).toHaveBeenCalledTimes(6)
    execLocalMock.mockResolvedValueOnce({
      stdout:
        '{"files":[],"folders":[{"name":"Workbench 上报"}],"limit":20,"offset":0,"totalCount":1}',
      stderr: ''
    })
    await expect(ensureReportFolder({}, 'bad-folder')).rejects.toMatchObject({
      category: 'cli-incompatible'
    })
    expect(execLocalMock).toHaveBeenCalledTimes(7)
  })

  it('classifies CLI failures, paces them inside the gateway window, and maps them to safe copy and deletion-retry handling', async () => {
    // All shapes below are verbatim from the field research (调研 §4).
    expect(
      classifyWelinkErrorText(
        'Error: Request upload URL failed (status 429): {"message":"Frequency Control","code":"48503"}'
      )
    ).toBe('rate-limit')
    expect(
      classifyWelinkErrorText(
        'Error: API returned error response:\n{"code":"404","message":{"code":"NoSuchUser","message":"This user does not exist.","requestId":"r-1","type":"error"}}'
      )
    ).toBe('config')
    expect(classifyWelinkErrorText('Error: Cannot open file: C:\\tmp\\x.md')).toBe('file')
    expect(
      classifyWelinkErrorText("Status: not authenticated\nHint: Run 'welink-cli auth login'.")
    ).toBe('auth')
    expect(classifyWelinkErrorText('User Token: EXPIRED')).toBe('auth')
    expect(
      classifyWelinkErrorText(
        'Error: Get folder list failed: dial tcp: lookup open.inner.welink.huawei.com: no such host (ENOTFOUND)'
      )
    ).toBe('network')
    expect(classifyWelinkErrorText('Timed out running welink-cli')).toBe('network')
    expect(
      classifyWelinkErrorText(
        'The following arguments were not expected: 0 --parent\nRun with --help for more information.'
      )
    ).toBe('cli-incompatible')
    expect(classifyWelinkErrorText('something else entirely')).toBe('unknown')

    const rateLimited = new WelinkReportError('rate-limit', 'Error: status 429 requestId=abc-123')
    expect(rateLimited.name).toBe('WelinkReportError')
    expect(rateLimited.message).toBe('WeLink 接口限流,请稍后重试。')
    // requestId-bearing bodies never reach users; they stay in the span cause.
    expect(rateLimited.message).not.toContain('requestId')
    expect(rateLimited.detail).toContain('requestId=abc-123')
    const long = new WelinkReportError('unknown', 'x'.repeat(900))
    expect(long.detail).toHaveLength(400)
    for (const category of [
      'not-installed',
      'cli-incompatible',
      'auth',
      'config',
      'rate-limit',
      'network',
      'file',
      'unknown'
    ] as const) {
      expect(new WelinkReportError(category, 'd').message.length).toBeGreaterThan(5)
    }
    execLocalMock.mockReset()
    execLocalMock.mockRejectedValueOnce(
      Object.assign(new Error('Command failed'), {
        stderr: 'Error: Get file info failed: This file does not exist.'
      })
    )
    await expect(removeReportFile({}, '12345', '777')).resolves.toBeUndefined()
    expect(execLocalMock).toHaveBeenLastCalledWith(
      'welink-cli',
      ['onebox', 'file-remove', '--space-id', '12345', '--file-id', '777'],
      { timeoutMs: 30_000 }
    )
    execLocalMock.mockRejectedValueOnce(new Error('unexpected server failure'))
    await expect(removeReportFile({}, '12345', '777')).rejects.toMatchObject({
      category: 'unknown'
    })
    execLocalMock.mockRejectedValueOnce(new Error('This user does not exist.'))
    await expect(removeReportFile({}, '12345', '777')).rejects.toMatchObject({
      category: 'config'
    })
    execLocalMock.mockRejectedValueOnce(Object.assign(new Error('Command failed'), { code: 109 }))
    await expect(removeReportFile({}, '12345', '777')).rejects.toMatchObject({
      category: 'cli-incompatible'
    })

    // #854: transient failures get bounded spaced retries; deterministic ones surface at once.
    expect(shouldRetryWelinkFailure(new WelinkReportError('rate-limit', 'd'), 0, 0)).toBe(true)
    expect(shouldRetryWelinkFailure(new WelinkReportError('network', 'd'), 2, 19_999)).toBe(true)
    expect(shouldRetryWelinkFailure(new WelinkReportError('network', 'd'), 3, 0)).toBe(false)
    expect(shouldRetryWelinkFailure(new WelinkReportError('rate-limit', 'd'), 0, 20_000)).toBe(
      false
    )
    for (const category of [
      'not-installed',
      'cli-incompatible',
      'auth',
      'config',
      'file',
      'unknown'
    ] as const) {
      expect(shouldRetryWelinkFailure(new WelinkReportError(category, 'd'), 0, 0)).toBe(false)
    }
    expect(shouldRetryWelinkFailure(new Error('boom'), 0, 0)).toBe(false)

    // Commands that create server-side state only re-run on an explicit rejection:
    // a lost response leaves it unknown whether the write already landed.
    expect(shouldRetryWelinkFailure(new WelinkReportError('rate-limit', 'd'), 0, 0, true)).toBe(
      true
    )
    expect(shouldRetryWelinkFailure(new WelinkReportError('network', 'd'), 0, 0, true)).toBe(false)

    // A 429'd download retries after the 1s spacing and succeeds on attempt 2.
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    try {
      execLocalMock.mockReset()
      execLocalMock
        .mockRejectedValueOnce(
          Object.assign(new Error('Command failed'), {
            stderr:
              'Error: Download failed (status 429): {"message":"Frequency Control","code":"48503"}'
          })
        )
        .mockResolvedValueOnce({ stdout: 'Download completed!', stderr: '' })
      const pending = downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team')
      await vi.advanceTimersByTimeAsync(1_000)
      await expect(pending).resolves.toBe('/tmp/bw-team')
      expect(execLocalMock).toHaveBeenCalledTimes(2)
      expect(execLocalMock).toHaveBeenNthCalledWith(
        2,
        'welink-cli',
        [
          'onebox',
          'file-download',
          '--space-id',
          '20065474',
          '--file-id',
          '355',
          '--output',
          '/tmp/bw-team'
        ],
        { timeoutMs: 19_000 }
      )

      execLocalMock.mockReset()
      execLocalMock.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) =>
            setTimeout(() => reject(new WelinkReportError('rate-limit', 'late response')), 19_999)
          )
      )
      const late = downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team')
      const lateResult = expect(late).rejects.toMatchObject({ category: 'rate-limit' })
      await vi.advanceTimersByTimeAsync(19_999)
      await lateResult
      expect(execLocalMock).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }

    // Smooth token-bucket pacing + global 429 circuit breaker + AbortSignal cancellation:
    // Requests are spaced by minGapMs (1.4s) so 4 concurrent callers never burst in 23ms,
    // and a 429 triggers a shared global cooldown window.
    _setLocalWelinkCliBinaryCacheForTests(null)
    _resetWelinkCliPacingForTests(5_500, 1_400, 6_000, 0)
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    try {
      // Smooth spacing: 4 simultaneous callers are paced 1.4s apart (no 23ms burst).
      execLocalMock.mockReset()
      execLocalMock.mockResolvedValue({ stdout: 'Download completed!', stderr: '' })
      const spaced = Array.from({ length: 4 }, () =>
        downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team')
      )
      await vi.advanceTimersByTimeAsync(10)
      expect(execLocalMock).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1_400)
      expect(execLocalMock).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1_400)
      expect(execLocalMock).toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(1_400)
      expect(execLocalMock).toHaveBeenCalledTimes(4)
      await expect(Promise.all(spaced)).resolves.toHaveLength(4)

      // AbortSignal cancels a queued caller without consuming a pacing slot.
      _resetWelinkCliPacingForTests(5_500, 1_400, 6_000, 0)
      execLocalMock.mockReset()
      execLocalMock.mockResolvedValue({ stdout: 'Download completed!', stderr: '' })
      const controller = new AbortController()
      const first = downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team')
      const aborted = downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team', {
        signal: controller.signal
      })
      const abortedAssertion = expect(aborted).rejects.toMatchObject({ name: 'AbortError' })
      await vi.advanceTimersByTimeAsync(10)
      expect(execLocalMock).toHaveBeenCalledTimes(1)
      controller.abort()
      await abortedAssertion
      await vi.advanceTimersByTimeAsync(2_000)
      await expect(first).resolves.toBe('/tmp/bw-team')
      expect(execLocalMock).toHaveBeenCalledTimes(1)

      // Production default pacing: serializes in-flight calls with 0ms post-completion idle sleep
      // across the initial 3-slot burst window instead of forcing a 1.4s inter-claim wait.
      _resetWelinkCliPacingForTests()
      execLocalMock.mockReset()
      let releaseFirst!: () => void
      let releaseSecond!: () => void
      execLocalMock
        .mockImplementationOnce(
          () =>
            new Promise<{ stdout: string; stderr: string }>((resolve) => {
              releaseFirst = () => resolve({ stdout: 'Download completed!', stderr: '' })
            })
        )
        .mockImplementationOnce(
          () =>
            new Promise<{ stdout: string; stderr: string }>((resolve) => {
              releaseSecond = () => resolve({ stdout: 'Download completed!', stderr: '' })
            })
        )
      const burstPair = Promise.all([
        downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team'),
        downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team')
      ])
      await vi.advanceTimersByTimeAsync(10)
      expect(execLocalMock).toHaveBeenCalledTimes(1)
      releaseFirst()
      await vi.advanceTimersByTimeAsync(1)
      expect(execLocalMock).toHaveBeenCalledTimes(2)
      releaseSecond()
      await expect(burstPair).resolves.toHaveLength(2)

      // Global 429 circuit breaker: a 429 opens the 6s shared cooldown so queued callers wait.
      _resetWelinkCliPacingForTests(5_500, 1_400, 6_000, 0)
      execLocalMock.mockReset()
      execLocalMock
        .mockRejectedValueOnce(new WelinkReportError('rate-limit', 'status 429'))
        .mockResolvedValue({ stdout: 'Download completed!', stderr: '' })
      const tripped = downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team')
      const waiter = downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team')
      await vi.advanceTimersByTimeAsync(10)
      expect(execLocalMock).toHaveBeenCalledTimes(1)
      expect(isWelinkRateLimitCooldownActive()).toBe(true)
      // At +3s, still inside 6s global cooldown: neither waiter nor retry has fired.
      await vi.advanceTimersByTimeAsync(3_000)
      expect(execLocalMock).toHaveBeenCalledTimes(1)
      // After cooldown expires (+6s) + minGap, both complete cleanly.
      await vi.advanceTimersByTimeAsync(10_000)
      await expect(Promise.all([tripped, waiter])).resolves.toHaveLength(2)
      expect(execLocalMock).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
      _resetWelinkCliPacingForTests()
      _setLocalWelinkCliBinaryCacheForTests(undefined)
    }
  })
})

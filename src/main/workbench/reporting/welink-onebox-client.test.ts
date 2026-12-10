import { describe, expect, it, vi } from 'vitest'
import { setActiveSink } from '../../observability/tracer'
import type * as PreflightCommandExec from '../../ipc/preflight/preflight-command-exec'
import { _resetWelinkCliPacingForTests } from './welink-cli-pacing'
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

const { execLocalMock } = vi.hoisted(() => ({ execLocalMock: vi.fn() }))

vi.mock('../../ipc/preflight/preflight-command-exec', async (importOriginal) => {
  const actual = await importOriginal<typeof PreflightCommandExec>()
  return { ...actual, execLocalPreflightCommandOrThrow: execLocalMock }
})

describe('welink onebox output protocol', () => {
  it('uses the CLI folder pagination and upload protocol without confusing parent flags', async () => {
    // This case walks the protocol end to end, so it issues more CLI calls than
    // the gateway window allows. They are mocked and never reach OneBox, so
    // pacing is switched off here and asserted separately below.
    _resetWelinkCliPacingForTests(0)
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

    // Pacing at the measured ceiling: the gateway refuses the fifth request
    // inside a rolling five seconds, so the fifth must wait for the window to
    // slide instead of being sent and rejected. Calls inside the budget are
    // never delayed — that is what keeps the normal three-command read fast.
    _resetWelinkCliPacingForTests()
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    try {
      // The queue gates slot CLAIMS, not command execution: four slow commands
      // inside the budget must all be in flight at once. A queue that also
      // serialized execution would have issued only the first by now, and one
      // 90s upload would freeze every other welink-cli feature behind it.
      execLocalMock.mockReset()
      execLocalMock.mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve({ stdout: 'Download completed!', stderr: '' }), 2_000)
          )
      )
      const slow = Array.from({ length: 4 }, () =>
        downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team')
      )
      await vi.advanceTimersByTimeAsync(10)
      expect(execLocalMock).toHaveBeenCalledTimes(4)
      await vi.advanceTimersByTimeAsync(2_000)
      await expect(Promise.all(slow)).resolves.toHaveLength(4)

      // Budget: six immediate calls, only four may go before the window slides.
      _resetWelinkCliPacingForTests()
      execLocalMock.mockReset()
      execLocalMock.mockResolvedValue({ stdout: 'Download completed!', stderr: '' })
      const downloads = Array.from({ length: 6 }, () =>
        downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team')
      )
      await vi.advanceTimersByTimeAsync(10)
      expect(execLocalMock).toHaveBeenCalledTimes(4)
      // CLI_WINDOW_MS (5.5s, the measured 5s plus spawn-latency margin) + 1.
      await vi.advanceTimersByTimeAsync(5_501)
      expect(execLocalMock).toHaveBeenCalledTimes(6)
      await expect(Promise.all(downloads)).resolves.toHaveLength(6)

      _resetWelinkCliPacingForTests()
      execLocalMock.mockReset()
      execLocalMock
        .mockRejectedValueOnce(new WelinkReportError('rate-limit', 'first attempt'))
        .mockResolvedValue({ stdout: 'Download completed!', stderr: '' })
      const queuedRetry = downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team')
      const expired = expect(queuedRetry).rejects.toMatchObject({ category: 'rate-limit' })
      const backlog = Array.from({ length: 15 }, () =>
        downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team')
      )
      await vi.advanceTimersByTimeAsync(20_000)
      await expired
      expect(execLocalMock).toHaveBeenCalledTimes(16)
      const following = downloadOneboxFile({}, '20065474', '355', '/tmp/bw-team')
      await vi.advanceTimersByTimeAsync(3_000)
      await expect(Promise.all([...backlog, following])).resolves.toHaveLength(16)
      expect(execLocalMock).toHaveBeenCalledTimes(17)
    } finally {
      vi.useRealTimers()
      _resetWelinkCliPacingForTests()
    }

    // #870: every CLI failure must leave a span carrying argv, exit category and raw stderr so a
    // production failure is diagnosable from the trace file / diagnostic bundle (kept inside this
    // existing case to respect the workbench vitest count ratchet, which only shrinks).
    const records: Record<string, unknown>[] = []
    setActiveSink({
      push: (record) => records.push(record as Record<string, unknown>),
      flush() {},
      close() {}
    })
    try {
      execLocalMock.mockReset()
      execLocalMock.mockRejectedValueOnce(
        Object.assign(new Error('Command failed'), {
          code: 1,
          stderr: 'Error: This user does not exist.'
        })
      )
      await expect(removeReportFile({}, '12345', '777')).rejects.toBeInstanceOf(WelinkReportError)
      const span = records.find((record) => record.name === 'workbench.welink.cli')
      expect(span).toBeTruthy()
      const attributes = span!.attributes as Record<string, unknown>
      expect(attributes.errorCode).toBe('config')
      expect(String(attributes['cli.argv'])).toContain('file-remove')
      expect(String(attributes['cli.stderr'])).toContain('This user does not exist.')
      const exit = span!.exit as { _tag: string; cause?: string }
      expect(exit._tag).toBe('Failure')
      expect(exit.cause).toContain('This user does not exist.')
    } finally {
      setActiveSink(null)
      execLocalMock.mockReset()
    }
  })
})

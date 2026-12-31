import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { outbound } from './welink-business'
import { createWelinkPushServer } from './welink-push-server'

const script = resolve('standard/skills/welink-push/scripts/send-media.mjs')
const { sendMedia } = await import(/* @vite-ignore */ pathToFileURL(script).href)
const space = '9876543210987654321'
const link = `https://clouddrive.huawei.com/f/${'a'.repeat(32)}`
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
)
let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'welink-send-'))
  await writeFile(join(dir, '示例.png'), png)
})
afterEach(() => rm(dir, { force: true, recursive: true }))

const destination = ['--assistant', 'test', '--group', '123']
const group = [...destination, '--allow-visitor-view']
function source(name = '示例.png') {
  return ['--path', join(dir, name)]
}

// Emulate only OneBox and the remote recipient. Route actual HTTP requests to a loopback gateway.
function fixture(
  roles = ['prohibitVisitors', 'viewer'],
  failEdit = false,
  direct: string | string[] = link
) {
  let copy = ''
  const run = vi.fn((args: string[]) => {
    const ok = (stdout: string, stderr = '') => ({ status: 0, stdout, stderr })
    switch (args[args.indexOf('onebox') + 1]) {
      case 'user-info':
        return ok(`{"cloudUserId":${space}}`)
      case 'file-upload':
        copy = args.at(-1)!
        return ok('File ID: 44\nFile ID: 45')
      case 'file-info':
        return ok(
          JSON.stringify({
            id: 45,
            spaceId: space,
            name: basename(copy),
            size: readFileSync(copy).length
          })
        )
      case 'file-share-link-get':
        return ok(
          JSON.stringify({ role: roles.shift(), plainAccessCode: 'code' }),
          JSON.stringify({ links: [{ url: typeof direct === 'string' ? direct : direct.shift() }] })
        )
      case 'file-share-link-edit':
        return failEdit ? { status: 1, stdout: '', stderr: `429 ${link}` } : ok('updated')
      default:
        throw new Error('unexpected operation')
    }
  })
  const request = vi.fn(async (_url: string, init: RequestInit) =>
    init.method === 'HEAD'
      ? new Response(null, { status: 204, headers: { 'X-Monica-Push': '1' } })
      : Response.json({ success: true })
  )
  return { run, request, pause: vi.fn(), copy: () => copy }
}

it('verifies one new personal copy and sends one image through the Bot gateway before the mention', async () => {
  const env = fixture()
  // The first get may create a link. Only retry a throttled read after the edit.
  const invoke = env.run.getMockImplementation()!
  let gets = 0
  env.run.mockImplementation((args) =>
    args.includes('file-share-link-get') && ++gets === 2
      ? { status: 1, stdout: '', stderr: '48503 Frequency Control' }
      : invoke(args)
  )
  const push = vi.fn((_bot: string, _group: string | null, _text: string, _at?: string[]) => null)
  const server = createWelinkPushServer(push)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('missing listener')
    }
    env.request.mockImplementation((url, init) =>
      fetch(`http://127.0.0.1:${address.port}${new URL(url).pathname}`, init)
    )
    expect(
      await sendMedia([...group, ...source(), '--mention', 'alice', '--caption', '见图'], env)
    ).toBe('SUBMITTED')
    const file = ['--space-id', space, '--file-id', '45']
    const get = ['-d', 'onebox', 'file-share-link-get', ...file]
    expect(env.run.mock.calls.map(([args]) => args)).toEqual([
      ['onebox', 'user-info'],
      ['onebox', 'file-upload', '--space-id', space, '--parent', '0', env.copy()],
      ['onebox', 'file-info', ...file],
      get,
      ['onebox', 'file-share-link-edit', ...file, '--role', 'viewer'],
      get,
      get
    ])
    expect(env.pause).toHaveBeenLastCalledWith(6400)
    expect(basename(env.copy())).toMatch(/^monica-[\da-f-]+\.png$/)
    expect(existsSync(env.copy())).toBe(false)
    const original = readFileSync(join(dir, '示例.png'))
    expect(original).toHaveLength(png.length)
    expect(original.equals(png)).toBe(true)
    expect(push).toHaveBeenCalledExactlyOnceWith('test', '123', expect.any(String), ['alice'])
    const text = push.mock.calls[0][2]
    const hash = createHash('md5').update(png).digest('hex')
    expect(text).toContain(
      `${link}|Img|${png.length}|示例.png|0|1;1;code|isOriginalImg:0;md5:${hash};`
    )
    expect(outbound(text, new Map([['alice', '小艾']]))).toEqual({
      body: text.split('\n')[0],
      business: { messageType: 'PICTURE_MSG' },
      followUp: { body: '@小艾 见图', atList: ['alice'] }
    })
  } finally {
    server.close()
  }
})

it('preserves viewer access and encodes each media type for the selected conversation', async () => {
  const jpeg = Buffer.from('ffd8ffe000040000ffc2000b08012c019001011100ffd9', 'hex')
  await writeFile(join(dir, 'report.txt'), 'abc')
  await writeFile(join(dir, '图.JPEG'), jpeg)
  await writeFile(join(dir, '图.gif'), Buffer.from('47494638396102000300', 'hex'))
  const headers = {
    '图.bmp': '424d6a1a00000000000036000000280000003900000027000000010018000000',
    '有损.webp': '524946464c000000574542505650382040000000d003009d012a390027003e6d',
    '无损.webp': '5249464622000000574542505650384c150000002f388009000750c088fe0780',
    '扩展.webp': '524946466c00000057454250565038580a000000080000003800002600005650'
  }
  for (const [name, hex] of Object.entries(headers)) {
    await writeFile(join(dir, name), Buffer.from(hex, 'hex'))
  }
  await writeFile(join(dir, 'movie.mp4'), 'video')
  for (const [file, flags, kind, fields] of [
    ['report.txt', [], 'FILE_MSG', '|File|3|report.txt|0|;;code|'],
    ['图.JPEG', [], 'PICTURE_MSG', '|0|400;300;code|'],
    ['图.gif', ['--caption', '插图'], 'IMAGESPAN_MSG', '|0|2;3;code|'],
    ...Object.keys(headers).map((file) => [file, [], 'PICTURE_MSG', '|0|57;39;code|'] as const),
    ['示例.png', ['--as-file'], 'FILE_MSG', `|File|${png.length}|示例.png|0|;;code|`],
    ['movie.mp4', ['--video', '4,640,360'], 'VIDEO_MSG', '|4|640;360;code|']
  ] as const) {
    const env = fixture(['viewer'])
    const args = [
      '--assistant',
      'test',
      '--private',
      '--allow-visitor-view',
      ...source(file),
      ...flags
    ]
    expect(await sendMedia(args, env)).toBe('SUBMITTED')
    expect(env.run).toHaveBeenCalledTimes(4)
    const body = JSON.parse(String(env.request.mock.calls[1][1].body))
    expect(body).toEqual({ assistant: 'test', text: expect.stringContaining(fields) })
    expect(outbound(body.text)?.business).toEqual({ messageType: kind })
  }
})

it('stops before upload for missing consent or login, a wrong local service or unsafe input', async () => {
  const blocked = fixture()
  for (const target of [destination, ['--assistant', 'test', '--private']]) {
    const args = [...target, ...source()]
    expect(await sendMedia(args, blocked)).toBe('CONSENT_REQUIRED')
    for (const flags of [
      ['--allow-visitor-view=false'],
      ['--allow-visitor-view', '--allow-visitor-view']
    ]) {
      expect(await sendMedia([...args, ...flags], blocked)).toBe('INVALID_ARGUMENTS')
    }
  }
  expect(blocked.run).not.toHaveBeenCalled()
  expect(blocked.request).not.toHaveBeenCalled()

  const check = spawnSync(process.execPath, [script, '--check'], {
    env: { PATH: dir, SystemRoot: process.env.SystemRoot },
    encoding: 'utf8',
    windowsHide: true
  })
  expect(check.status).toBe(1)
  expect(check.stdout.trim()).toBe('{"status":"CLI_UNAVAILABLE"}')
  expect(check.stderr).toBe('')
  const env = fixture()
  env.run.mockReturnValueOnce({ status: 1, stdout: '', stderr: 'not logged in' })
  expect(await sendMedia(['--check'], env)).toBe('CLI_UNAVAILABLE')
  expect(await sendMedia(['--check'], env)).toBe('READY')
  expect(env.request).not.toHaveBeenCalled()
  const args = [...group, ...source()]
  env.request.mockResolvedValueOnce(new Response(null, { status: 204 }))
  expect(await sendMedia(args, env)).toBe('GATEWAY_UNAVAILABLE')
  for (const caption of ['/:um_end', '字'.repeat(22000)]) {
    expect(await sendMedia([...args, '--caption', caption], env)).toBe('INVALID_ARGUMENTS')
  }
  await writeFile(join(dir, 'empty.png'), '')
  expect(await sendMedia([...group, ...source('empty.png')], env)).toBe('INVALID_FILE')
  expect(env.copy()).toBe('')
})

it('does not publish after a mismatched upload or unverified guest permission', async () => {
  const args = [...group, ...source()]
  const wrong = fixture()
  wrong.run.mockReturnValueOnce({ status: 0, stdout: '{"cloudUserId":"42"}', stderr: '' })
  expect(await sendMedia(args, wrong)).toBe('UPLOAD_UNCONFIRMED')
  expect(wrong.run).toHaveBeenCalledTimes(3)
  for (const direct of [
    `${link}?sig=token`,
    `${link}.png`,
    `${link}#token`,
    `https://example.org/?dest=${link}`,
    link.replace('/f/', '/F/'),
    link.replace('/f/', '/p/')
  ]) {
    const env = fixture(undefined, false, direct)
    expect(await sendMedia(args, env)).toBe('SHARE_UNCONFIRMED')
    expect(env.run).toHaveBeenCalledTimes(4)
    expect(env.request).toHaveBeenCalledTimes(1)
  }
  const denied = fixture(['prohibitVisitors'], true)
  expect(await sendMedia(args, denied)).toBe('SHARE_UNCONFIRMED')
  expect(denied.run).toHaveBeenCalledTimes(5)
  expect(denied.request).toHaveBeenCalledTimes(1)
  async function expectStopped(env: ReturnType<typeof fixture>, edits: number, scenario: string) {
    expect(await sendMedia(args, env), scenario).toBe('SHARE_UNCONFIRMED')
    const calls = env.run.mock.calls.filter(([args]) => args.includes('file-share-link-edit'))
    expect(calls, scenario).toHaveLength(edits)
    expect(
      env.request.mock.calls.map(([, init]) => init.method),
      scenario
    ).toEqual(['HEAD'])
    expect(existsSync(env.copy()), scenario).toBe(false)
  }
  for (const roles of [['editor'], ['previewer'], ['unknown'], []]) {
    const label = roles[0] ?? 'missing'
    await expectStopped(fixture([...roles]), 0, `initial: ${label}`)
    await expectStopped(fixture(['prohibitVisitors', ...roles]), 1, `readback: ${label}`)
  }
  await expectStopped(fixture(['prohibitVisitors', 'prohibitVisitors']), 1, 'still prohibited')
  const changed = `https://clouddrive.huawei.com/f/${'b'.repeat(32)}`
  await expectStopped(fixture(undefined, false, [link, changed]), 1, 'changed link')
})

it('keeps a partial 409 result and never retries a write or exposes diagnostic text', async () => {
  const args = [...group, ...source()]
  const busy = fixture()
  busy.run
    .mockReturnValueOnce({ status: 0, stdout: '{"cloudUserId":"42"}', stderr: '' })
    .mockReturnValueOnce({ status: 1, stdout: '', stderr: `429 ${link}` })
  expect(await sendMedia(args, busy)).toBe('UPLOAD_UNCONFIRMED')
  expect(busy.run).toHaveBeenCalledTimes(2)
  for (const error of ['MEDIA_SUBMITTED_MENTION_UNCONFIRMED', link]) {
    const env = fixture()
    env.request
      .mockImplementationOnce(
        async () => new Response(null, { status: 204, headers: { 'X-Monica-Push': '1' } })
      )
      .mockResolvedValueOnce(Response.json({ error }, { status: 409 }))
    expect(await sendMedia([...args, '--mention', 'alice'], env)).toBe(
      error === link ? 'UNKNOWN' : error
    )
    expect(env.request).toHaveBeenCalledTimes(2)
  }
})

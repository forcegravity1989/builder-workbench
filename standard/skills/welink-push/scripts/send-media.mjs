import { randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { attachment, describe } from './media.mjs'
import { personalSpace } from './onebox.mjs'

const endpoint = 'http://127.0.0.1:3000/push'
const known = new Set([
  'MEDIA_PENDING',
  'MEDIA_SUBMITTED_MENTION_UNCONFIRMED',
  'SEND_FAILED',
  'SESSION_NOT_FOUND',
  'SESSION_AMBIGUOUS',
  'ASSISTANT_NOT_FOUND',
  'ASSISTANT_AMBIGUOUS',
  'ASSISTANT_UNAVAILABLE',
  'ASSISTANT_NOT_CONNECTED',
  'INVALID_MENTIONS',
  'INVALID_MEDIA'
])

function target(args) {
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      assistant: { type: 'string' },
      group: { type: 'string' },
      private: { type: 'boolean' },
      path: { type: 'string' },
      mention: { type: 'string', multiple: true },
      caption: { type: 'string' },
      video: { type: 'string' },
      'as-file': { type: 'boolean' },
      'allow-visitor-view': { type: 'boolean' }
    }
  })
  const flags = tokens.filter((t) => t.name !== 'mention').map((t) => t.name)
  const { assistant, group, path, caption, mention } = values
  if (
    new Set(flags).size !== flags.length ||
    !assistant?.trim() ||
    (values.private ? group !== undefined || mention : !/^\d+$/.test(group ?? '')) ||
    mention?.some((account) => !/^\w[\w.-]{0,127}$/.test(account)) ||
    /\/:um_|\0/i.test(caption ?? '') ||
    !path ||
    !isAbsolute(path) ||
    /[\\/:*?"<>|\p{Cc}]/u.test(basename(path)) ||
    /^\.+$/.test(basename(path))
  ) {
    throw new Error('invalid parameters')
  }
  return values
}

function payload({ assistant, group, mention, caption }, item) {
  return JSON.stringify({
    assistant,
    groupId: group,
    atAccountList: mention,
    text: caption ? `${item}\n${caption}` : item
  })
}

async function submit(request, options, item) {
  const result = await request(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(120000),
    headers: { 'Content-Type': 'application/json' },
    body: payload(options, item)
  })
  const body = await result.json()
  if (result.ok && body.success === true) {
    return 'SUBMITTED'
  }
  return known.has(body.error) ? body.error : 'UNKNOWN'
}

// Only return allowlisted statuses. Neither the model nor its transcript needs a link or access code.
export async function sendMedia(args, dependencies = {}) {
  const request = dependencies.request ?? fetch
  const cloud = personalSpace(dependencies)
  let failure = 'INVALID_ARGUMENTS'
  try {
    const check = args.length === 1 && args[0] === '--check'
    const options = check ? null : target(args)
    if (options && !options['allow-visitor-view']) {
      return 'CONSENT_REQUIRED'
    }
    failure = 'CLI_UNAVAILABLE'
    const space = await cloud.check()
    if (check) {
      return 'READY'
    }

    failure = 'GATEWAY_UNAVAILABLE'
    const probe = await request(endpoint, {
      method: 'HEAD',
      redirect: 'error',
      signal: AbortSignal.timeout(5000)
    })
    if (probe.status !== 204 || probe.headers.get('X-Monica-Push') !== '1') {
      return failure
    }

    failure = 'INVALID_FILE'
    const source = options.path
    if (!(await stat(source)).isFile()) {
      return failure
    }
    const dir = await mkdtemp(join(tmpdir(), 'monica-media-'))
    let item
    try {
      // Only authorize this unique snapshot. Never overwrite or open an existing namesake.
      const path = join(dir, `monica-${randomUUID()}${extname(source)}`)
      await copyFile(source, path)
      const media = await describe(path, basename(source), options)
      // Reserve the largest direct URL and access code the OneBox parser accepts.
      const maxShare = { link: 'x'.repeat(128), code: 'x'.repeat(128) }
      if (Buffer.byteLength(payload(options, attachment(media, maxShare))) > 65536) {
        return 'INVALID_ARGUMENTS'
      }
      failure = 'UPLOAD_UNCONFIRMED'
      const file = await cloud.upload(space, path, media)
      failure = 'SHARE_UNCONFIRMED'
      item = attachment(media, await cloud.authorize(file))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
    failure = 'UNKNOWN'
    return await submit(request, options, item)
  } catch {
    return failure
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const status = await sendMedia(process.argv.slice(2))
  console.log(JSON.stringify({ status }))
  if (status !== 'READY' && status !== 'SUBMITTED') {
    process.exitCode = 1
  }
}

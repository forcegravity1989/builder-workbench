import { spawnSync } from 'node:child_process'
import { basename } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { welinkBinary } from './cli.mjs'

function invoke(args) {
  return spawnSync(welinkBinary(), args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    // Debug output can exceed 10 MiB even when the link response is small.
    maxBuffer: (args[0] === '-d' ? 100 : 8) * 1024 * 1024,
    timeout: 120000
  })
}

function json(text) {
  // Some CLI builds prefix a progress line. Preserve large numeric OneBox identifiers.
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1), (_, value, ctx) =>
    typeof value === 'number' && !Number.isSafeInteger(value) ? ctx.source : value
  )
}

function id(value) {
  if (!/^[1-9]\d*$/.test(String(value))) {
    throw new Error('missing ID')
  }
  return String(value)
}

// Pace requests per send. Retry a throttled read only, never a write or link creation.
export function personalSpace({ run = invoke, pause = wait }) {
  let called = false
  async function cli(command, args = [], existingShare = false) {
    const flags = command === 'file-share-link-get' ? ['-d'] : []
    const read = command === 'user-info' || command === 'file-info' || existingShare
    for (let i = 0; i < 3; i++) {
      if (called) {
        await pause(3200 * 2 ** i)
      }
      called = true
      const { status, stdout, stderr } = run([...flags, 'onebox', command, ...args])
      if (status === 0) {
        return { stdout, stderr }
      }
      if (!read || !/\b(?:429|48503)\b|Frequency Control/i.test(stdout + stderr)) {
        break
      }
    }
    throw new Error('OneBox request failed')
  }

  async function share(file, existingShare = false) {
    // The direct URL may appear only in debug output. Never print either stream.
    const { stdout, stderr } = await cli('file-share-link-get', file, existingShare)
    const { role, plainAccessCode } = json(stdout)
    const code = plainAccessCode ?? ''
    const links = new Set(
      // Match only a complete token, including in a quoted or escaped JSON response.
      `${stdout}\n${stderr}`
        .replaceAll('\\"', '"')
        .match(
          /(?<![^\s"'])https:\/\/clouddrive(?:-[a-z0-9]{1,48})?\.huawei\.com\/f\/[a-fA-F0-9]{32}(?=$|[\s"'])/g
        )
    )
    if (links.size !== 1 || typeof code !== 'string' || !/^[\w-]{0,128}$/.test(code)) {
      throw new Error('invalid direct share')
    }
    return { role, code, link: [...links][0] }
  }

  return {
    async check() {
      const { stdout } = await cli('user-info')
      return ['--space-id', id(json(stdout).cloudUserId)]
    },
    async upload(space, path, media) {
      const { stdout } = await cli('file-upload', [...space, '--parent', '0', path])
      const fileId = id([...stdout.matchAll(/File ID:\s*(\d+)/gi)].at(-1)?.[1] ?? json(stdout).id)
      const file = [...space, '--file-id', fileId]
      const info = json((await cli('file-info', file)).stdout)
      if (
        id(info.id) !== fileId ||
        (info.spaceId != null && id(info.spaceId) !== space[1]) ||
        info.name !== basename(path) ||
        Number(info.size) !== media.size ||
        (info.md5 && info.md5.toLowerCase() !== media.md5)
      ) {
        throw new Error('unverified upload')
      }
      return file
    },
    async authorize(file) {
      const initial = await share(file)
      if (['viewer', 'previewer', 'editor'].includes(initial.role)) {
        return initial
      }
      if (initial.role !== 'prohibitVisitors') {
        throw new Error('unknown role')
      }
      await cli('file-share-link-edit', [...file, '--role', 'viewer'])
      // Only this read refers to an existing share. The first get may create it.
      const verified = await share(file, true)
      if (verified.role !== 'viewer' || verified.link !== initial.link) {
        throw new Error('unverified permission')
      }
      return verified
    }
  }
}

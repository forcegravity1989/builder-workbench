import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ShareError } from './errors.mjs'

const hash = (value) => createHash('sha256').update(value).digest('hex')
const missing = () => new ShareError(404, 'not_found', 'Bot link not found.')
const moved = () => new ShareError(409, 'moved', 'Bot link changed.')
const identifier = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
const digest = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

// One writer per service. A metadata rename makes a new immutable archive visible atomically.
export function createBotShares(dataDir) {
  const root = join(dataDir, 'bot-shares')
  let tail = Promise.resolve()
  function serial(operation) {
    const result = tail.then(operation)
    tail = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }
  const metadata = (id) => join(root, `${id}.json`)
  const archive = (record) => join(root, record.blob)
  async function read(id) {
    try {
      return JSON.parse(await readFile(metadata(id), 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') {
        throw missing()
      }
      throw error
    }
  }
  async function owned(owner) {
    await mkdir(root, { recursive: true, mode: 0o700 })
    const records = []
    for (const file of await readdir(root)) {
      if (!/^bw_[a-f0-9]{32}\.json$/.test(file)) {
        continue
      }
      const record = await read(file.slice(0, -5))
      if (record.owner === owner) {
        records.push(record)
      }
    }
    return records
  }
  return async function handle({ request, response, url, token, body, sendJson }) {
    const match = /^\/api\/bot-shares(?:\/(bw_[0-9a-f]{32})(\/archive)?)?$/.exec(url.pathname)
    if (!match) {
      throw missing()
    }
    const [, id, download] = match
    response.setHeader('cache-control', 'no-store')
    const send = (value) => sendJson(response, 200, value, request.method)
    if (request.method === 'GET' && id) {
      const result = await serial(async () => {
        const record = await read(id)
        const wanted = url.searchParams.get('versionId')
        if (wanted && wanted !== record.version.versionId) {
          throw moved()
        }
        if (!download) {
          return record.version
        }
        if (!wanted) {
          throw missing()
        }
        return readFile(archive(record))
      })
      if (!download) {
        return send(result)
      }
      response.writeHead(200, {
        'content-type': 'application/vnd.orca.skill+tar+gzip',
        'content-length': result.length,
        'x-content-type-options': 'nosniff'
      })
      response.end(result)
      return
    }
    const owner = hash(token)
    if (request.method === 'DELETE' && id && !download) {
      await serial(async () => {
        const record = await read(id)
        if (record.owner !== owner) {
          throw missing()
        }
        await rm(metadata(id))
        await rm(archive(record), { force: true })
      })
      return send(true)
    }
    if (id) {
      throw missing()
    }
    if (request.method === 'GET') {
      return send(await serial(async () => (await owned(owner)).map((r) => r.share)))
    }
    if (request.method !== 'POST') {
      throw missing()
    }
    const { name, packageId, versionId, displayName, archiveSha256, packageDigest, content, link } =
      body ?? {}
    if (
      !identifier(name) ||
      !name.startsWith('bot-') ||
      !identifier(packageId) ||
      !identifier(versionId) ||
      !digest(packageDigest) ||
      !digest(archiveSha256) ||
      typeof displayName !== 'string' ||
      displayName.length > 512 ||
      typeof content !== 'string' ||
      content.length > 55924056
    ) {
      throw new ShareError(400, 'invalid_request', 'Invalid bot package.')
    }
    const bytes = Buffer.from(content, 'base64')
    if (!bytes.length || bytes.length > 40 * 1024 * 1024 || hash(bytes) !== archiveSha256) {
      throw new ShareError(400, 'invalid_request', 'Invalid bot archive.')
    }
    return send(
      await serial(async () => {
        const records = await owned(owner)
        const old = records.find((r) => r.share.name === name)
        if (link && (!old || old.share.id !== link.shareId)) {
          throw missing()
        }
        if (
          old &&
          (old.share.packageId !== packageId ||
            (link && old.share.pinnedVersionId !== link.expectedVersionId))
        ) {
          throw moved()
        }
        if (old?.share.pinnedVersionId === versionId) {
          if (old.version.archiveSha256 !== archiveSha256) {
            throw moved()
          }
          return { share: old.share, version: old.version }
        }
        const now = new Date().toISOString()
        const share = {
          id: old?.share.id ?? `bw_${randomBytes(16).toString('hex')}`,
          createdAt: old?.share.createdAt ?? now,
          canonical: true,
          name,
          packageId,
          pinnedVersionId: versionId
        }
        const version = {
          name,
          packageId,
          versionId,
          archiveSha256,
          packageDigest,
          compressedBytes: bytes.length,
          manifest: { displayName },
          description: '',
          publisher: { displayName: null },
          createdAt: now,
          publishedAt: now
        }
        const record = { share, version, owner, blob: `${randomUUID()}.bin` }
        const tmp = `${metadata(share.id)}.tmp`
        try {
          await writeFile(archive(record), bytes, { mode: 0o600, flag: 'wx' })
          await writeFile(tmp, JSON.stringify(record), { mode: 0o600 })
          await rename(tmp, metadata(share.id))
        } catch (error) {
          await rm(archive(record), { force: true })
          await rm(tmp, { force: true })
          throw error
        }
        if (old) {
          await rm(archive(old), { force: true })
        }
        return { share, version }
      })
    )
  }
}

import { execFile } from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ShareError } from './errors.mjs'
import {
  commitPattern,
  manifestPath,
  projectIdPattern,
  projectName,
  readManifest,
  requireInput,
  validatePublication
} from './project-materials.mjs'

const main = 'refs/heads/main'
const empty = '0'.repeat(40)
const digest = (text) => createHash('sha256').update(text).digest('hex')
const missing = () => new ShareError(404, 'project_not_found', 'Project or revision not found.')
const conflict = () =>
  new ShareError(409, 'project_conflict', 'Reload the published project before saving.')
const denied = () =>
  new ShareError(403, 'project_read_only', 'Only the project creator can publish.')

// A private bare repository per project. No arbitrary Git command, file selector or ref from the client.
function git(dir, args, input = '', index) {
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) => !key.startsWith('GIT_') && !key.startsWith('BW_')
      )
    )
    env.GIT_CONFIG_NOSYSTEM = '1'
    env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null'
    if (index) {
      env.GIT_INDEX_FILE = index
    }
    const child = execFile(
      'git',
      [
        '-c',
        'user.name=Monica',
        '-c',
        'user.email=monica@localhost',
        '-c',
        'core.autocrlf=false',
        ...args
      ],
      {
        cwd: dir,
        env,
        windowsHide: true,
        timeout: 15000,
        maxBuffer: 10 * 1024 * 1024
      },
      (error, stdout) => {
        if (error) {
          reject(new ShareError(503, 'project_store_unavailable', 'Project storage unavailable.'))
        } else {
          resolve(stdout)
        }
      }
    )
    child.stdin.on('error', () => {}) // execFile reports early exits.
    child.stdin.end(input)
  })
}

async function metadata(dir) {
  try {
    return JSON.parse(await readFile(join(dir, 'project.json'), 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

async function head(dir) {
  const result = (await git(dir, ['for-each-ref', '--format=%(objectname)', main])).trim()
  return result || null
}

async function history(dir, tip) {
  if (!tip) {
    return []
  }
  return (await git(dir, ['log', '--format=%H %ct %s', tip]))
    .trim()
    .split('\n')
    .map((line) => {
      const [revision, time, operation, hash] = line.split(' ')
      return { revision, publishedAt: new Date(Number(time) * 1000).toISOString(), operation, hash }
    })
}

async function snapshot(dir, revision) {
  const listing = await git(dir, ['ls-tree', '-rz', '-l', revision])
  const files = {}
  let total = 0
  const paths = listing.split('\0').filter(Boolean)
  if (paths.length > 512) {
    throw new ShareError(413, 'project_full', 'Too many project files.')
  }
  for (const line of paths) {
    const [entry, path] = line.split('\t')
    const [, , blob, size] = entry.split(/ +/)
    total += Number(size)
    if (total > 8 * 1024 * 1024) {
      throw new ShareError(413, 'project_full', 'Project size limit reached.')
    }
    files[path] = await git(dir, ['cat-file', 'blob', blob])
  }
  return files
}

async function publish(dir, body, tip, records) {
  const { files } = validatePublication(body)
  const hash = digest(JSON.stringify([body.base, files]))
  const prior = records.find((item) => item.operation === body.operationId)
  if (prior) {
    if (prior.hash !== hash) {
      throw conflict()
    }
    return prior.revision
  }
  if (tip !== body.base) {
    throw conflict()
  }
  const index = join(dir, `index-${randomUUID()}`)
  try {
    if (tip) {
      await git(dir, ['read-tree', tip], '', index)
    }
    let entries = ''
    for (const [path, raw] of files) {
      const blob = (await git(dir, ['hash-object', '-w', '--stdin'], raw)).trim()
      entries += `100644 ${blob}\t${path}\0`
    }
    await git(dir, ['update-index', '-z', '--index-info'], entries, index)
    const tree = (await git(dir, ['write-tree'], '', index)).trim()
    const revision = (
      await git(dir, [
        'commit-tree',
        tree,
        ...(tip ? ['-p', tip] : []),
        '-m',
        `${body.operationId} ${hash}`
      ])
    ).trim()
    const checked = await snapshot(dir, revision)
    requireInput(files.every(([path, raw]) => checked[path] === raw))
    // One atomic compare-and-swap publishes the complete tree. Unreachable objects cannot be read.
    await git(dir, ['update-ref', main, revision, tip ?? empty])
    return revision
  } finally {
    await rm(index, { force: true })
  }
}

export function createProjectStore(root) {
  const pending = new Map()
  async function write(id, run) {
    const previous = pending.get(id) ?? Promise.resolve()
    const result = previous.then(run, run)
    pending.set(id, result)
    try {
      return await result
    } finally {
      if (pending.get(id) === result) {
        pending.delete(id)
      }
    }
  }

  return {
    async owned(subject) {
      await mkdir(root, { recursive: true, mode: 0o700 })
      const projects = []
      for (const id of await readdir(root)) {
        if (!projectIdPattern.test(id)) {
          continue
        }
        const info = await metadata(join(root, id))
        if (info?.creator === subject) {
          projects.push({ id, name: info.name })
        }
      }
      return { projects }
    },
    async prepare(id, subject, body) {
      requireInput(projectIdPattern.test(id))
      const name = projectName(body?.name)
      const inventory = body?.inventory
      requireInput(typeof inventory === 'string' && /^[0-9a-f]{64}$/.test(inventory))
      return write('prepare', async () => {
        await mkdir(root, { recursive: true, mode: 0o700 })
        // Reuse the original address after the desktop registration or the group pointer is removed.
        for (const candidate of await readdir(root)) {
          if (!projectIdPattern.test(candidate)) {
            continue
          }
          const prior = await metadata(join(root, candidate))
          if (prior?.creator === subject && prior.inventory === inventory) {
            return { id: candidate, name: prior.name, revision: await head(join(root, candidate)) }
          }
        }
        const dir = join(root, id)
        const existing = await metadata(dir)
        if (existing) {
          if (existing.creator !== subject) {
            throw denied()
          }
          if (existing.inventory !== inventory) {
            throw conflict()
          }
        } else {
          await mkdir(root, { recursive: true, mode: 0o700 })
          const staging = join(root, `.prepare-${randomUUID()}`)
          await mkdir(staging, { mode: 0o700 })
          try {
            await git(staging, ['init', '--bare', '--initial-branch=main', '--object-format=sha1'])
            await writeFile(
              join(staging, 'project.json'),
              JSON.stringify({ creator: subject, name, inventory }),
              { mode: 0o600, flag: 'wx' }
            )
            await rename(staging, dir)
          } finally {
            await rm(staging, { recursive: true, force: true })
          }
        }
        return { id, name, revision: await head(dir) }
      })
    },
    async publish(id, subject, body) {
      requireInput(projectIdPattern.test(id))
      return write(id, async () => {
        const dir = join(root, id)
        const info = await metadata(dir)
        if (!info) {
          throw missing()
        }
        if (info.creator !== subject) {
          throw denied()
        }
        requireInput(typeof body?.files?.[manifestPath] === 'string')
        const data = readManifest(body.files[manifestPath])
        requireInput(digest(JSON.stringify([...data.repositories].sort())) === info.inventory)
        const tip = await head(dir)
        const revision = await publish(dir, body, tip, await history(dir, tip))
        return { id, revision, current: await head(dir) }
      })
    },
    async read(id, subject, requested, known) {
      requireInput(projectIdPattern.test(id))
      const dir = join(root, id)
      const info = await metadata(dir)
      if (!info) {
        throw missing()
      }
      const canWrite = info.creator === subject
      const tip = await head(dir)
      if (!tip) {
        if (!canWrite) {
          throw missing()
        }
        return { id, canWrite, revision: null, name: info.name }
      }
      const revision = requested ?? tip
      requireInput(commitPattern.test(revision))
      if (known === tip && revision === tip) {
        return { id, canWrite, revision, unchanged: true }
      }
      const records = await history(dir, tip)
      const record = records.find((item) => item.revision === revision)
      if (!record) {
        throw missing()
      }
      const files = await snapshot(dir, revision)
      const { name } = readManifest(files[manifestPath])
      return { id, canWrite, revision, name, files, publishedAt: record.publishedAt }
    }
  }
}

import { execFile } from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { validateDocument } from './project-documents.mjs'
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
const staging = 'refs/monica/activation'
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
        encoding: args.includes('--batch') ? 'buffer' : 'utf8',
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

async function head(dir, ref = main) {
  const result = (await git(dir, ['for-each-ref', '--format=%(objectname)', ref])).trim()
  return result || null
}

// Include changed paths with the log so a charter edit never changes the date of a plan.
// All accepted paths start with .bw/, so the @ record marker cannot occur at their start.
async function history(dir, tip) {
  if (!tip) {
    return []
  }
  const raw = await git(dir, ['log', '-z', '--name-only', '--format=@%H %ct %s', tip])
  const records = []
  for (const field of raw.split('\0')) {
    if (field.startsWith('@')) {
      const [revision, time, operation, hash] = field.slice(1).split(' ')
      records.push({
        revision,
        publishedAt: new Date(Number(time) * 1000).toISOString(),
        operation,
        hash,
        paths: []
      })
    } else if (field) {
      records.at(-1).paths.push(field.replace(/^\n/, ''))
    }
  }
  return records
}

function fileRevisions(records, index) {
  const result = {}
  for (const { revision, publishedAt, paths } of records.slice(index)) {
    for (const path of paths) {
      result[path] ??= { revision, publishedAt }
    }
  }
  return result
}

async function snapshot(dir, revision) {
  const listing = await git(dir, ['ls-tree', '-rz', '-l', revision])
  const paths = listing
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [entry, path] = line.split('\t')
      const [mode, type, blob, size] = entry.split(/ +/)
      requireInput(
        mode === '100644' && type === 'blob' && commitPattern.test(blob) && path.startsWith('.bw/')
      )
      return { blob, path, size: Number(size) }
    })
  if (paths.length > 512 || paths.reduce((sum, item) => sum + item.size, 0) > 8 * 1024 * 1024) {
    throw new ShareError(413, 'project_full', 'Project size limit reached.')
  }
  // One Git process per snapshot instead of one per archived version file. Lengths are bytes.
  const input = paths.map(({ blob }) => `${blob}\n`).join('')
  const output = await git(dir, ['cat-file', '--batch'], input)
  let cursor = 0
  const files = {}
  for (const { blob, path, size } of paths) {
    const end = output.indexOf(10, cursor)
    requireInput(end >= cursor && output.toString('ascii', cursor, end) === `${blob} blob ${size}`)
    cursor = end + 1
    files[path] = output.toString('utf8', cursor, cursor + size)
    cursor += size
    requireInput(output[cursor++] === 10)
  }
  return files
}

const inventoryOf = (manifest) => digest(JSON.stringify([...manifest.repositories].sort()))

async function publishedManifest(dir, tip) {
  return readManifest(await git(dir, ['cat-file', 'blob', `${tip}:${manifestPath}`]))
}

async function checkDocument(dir, records, path, raw, repositories) {
  const dependency = validateDocument(path, raw, repositories)
  if (!dependency) {
    return
  }
  const { ref, type, results } = dependency
  requireInput(records.some((item) => item.revision === ref.sourceCommit))
  const requested = `.bw/planning/${ref.version}/${type}.json`
  const file = (await snapshot(dir, ref.sourceCommit))[requested]
  requireInput(file && `sha256:${digest(file)}` === ref.revision)
  const pinned = JSON.parse(file)
  requireInput(pinned.version === ref.version && pinned.cycleId === ref.cycleId)
  if (results) {
    const goals = new Set(pinned.goals.map((goal) => goal.goalId))
    requireInput(results.every((row) => goals.has(row.goalId)))
  }
}

async function publish(dir, body, previousTip, initialInventory, checkInventory, ref) {
  const { files } = validatePublication(body)
  // A retry starts a fresh private chain. It must not inherit any file from the failed attempt.
  const tip = ref === staging && body.base === null ? null : previousTip
  const records = await history(dir, tip)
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
  const previous = tip ? await publishedManifest(dir, tip) : null
  const next = Object.hasOwn(body.files, manifestPath)
    ? readManifest(body.files[manifestPath])
    : previous
  if (!previous) {
    requireInput(inventoryOf(next) === initialInventory)
  }
  if (previous && previous !== next) {
    requireInput(ref === main)
    requireInput(previous.repositories.every((repo) => next.repositories.includes(repo)))
    await checkInventory(inventoryOf(next))
  }
  for (const [path, raw] of files) {
    if (path !== manifestPath) {
      await checkDocument(dir, records, path, raw, next.repositories)
    }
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
    await git(dir, ['update-ref', ref, revision, previousTip ?? empty])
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

  // project.json holds only the initial reservation. Once published, the committed inventory
  // is authoritative even after a crash between advancing main and returning the response.
  async function lookup(subject, inventory, except) {
    for (const candidate of await readdir(root)) {
      if (candidate === except || !projectIdPattern.test(candidate)) {
        continue
      }
      const dir = join(root, candidate)
      const prior = await metadata(dir)
      if (prior?.creator !== subject) {
        continue
      }
      const revision = await head(dir)
      const latest = revision ? await publishedManifest(dir, revision) : null
      if ((latest ? inventoryOf(latest) : prior.inventory) === inventory) {
        return { id: candidate, name: latest?.name ?? prior.name, revision }
      }
    }
    return null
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
          const dir = join(root, id)
          const tip = await head(dir)
          const published = tip ? await publishedManifest(dir, tip) : null
          projects.push({
            id,
            name: published?.name ?? info.name,
            repositories: published?.repositories ?? []
          })
        }
      }
      return { projects }
    },
    async prepare(id, subject, body) {
      requireInput(projectIdPattern.test(id))
      const name = projectName(body?.name)
      const inventory = body?.inventory
      requireInput(typeof inventory === 'string' && /^[0-9a-f]{64}$/.test(inventory))
      return write(subject, async () => {
        await mkdir(root, { recursive: true, mode: 0o700 })
        const dir = join(root, id)
        const existing = await metadata(dir)
        if (existing) {
          if (existing.creator !== subject) {
            throw denied()
          }
          const revision = await head(dir)
          if (!revision && existing.inventory !== inventory) {
            throw conflict()
          }
          return {
            id,
            name: revision ? (await publishedManifest(dir, revision)).name : existing.name,
            revision
          }
        }
        const matching = await lookup(subject, inventory, id)
        if (matching) {
          return matching
        }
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
        return { id, name, revision: await head(dir) }
      })
    },
    async publish(id, subject, body) {
      requireInput(projectIdPattern.test(id))
      return write(subject, async () => {
        const dir = join(root, id)
        const info = await metadata(dir)
        if (!info) {
          throw missing()
        }
        if (info.creator !== subject) {
          throw denied()
        }
        const tip = await head(dir)
        // Never serve private history, even by SHA. Promotion makes the complete
        // chain reachable from main in one transaction and consumes this exact stage.
        if (body?.activate !== undefined) {
          const revision = body.activate
          requireInput(typeof revision === 'string' && commitPattern.test(revision))
          if (tip === revision) {
            return { id, revision, current: tip }
          }
          if (tip || (await head(dir, staging)) !== revision) {
            throw conflict()
          }
          await git(
            dir,
            ['update-ref', '--stdin'],
            `create ${main} ${revision}\ndelete ${staging} ${revision}\n`
          )
          return { id, revision, current: revision }
        }
        const stage = body?.stage !== undefined
        if (stage && tip) {
          throw conflict()
        }
        const revision = await publish(
          dir,
          stage ? body.stage : body,
          stage ? await head(dir, staging) : tip,
          info.inventory,
          async (inventory) => {
            if (await lookup(subject, inventory, id)) {
              throw conflict()
            }
          },
          stage ? staging : main
        )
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
      const index = records.findIndex((item) => item.revision === revision)
      const record = records[index]
      if (!record) {
        throw missing()
      }
      const files = await snapshot(dir, revision)
      const { name } = readManifest(files[manifestPath])
      return {
        id,
        canWrite,
        revision,
        name,
        files,
        fileRevisions: fileRevisions(records, index),
        publishedAt: record.publishedAt
      }
    }
  }
}

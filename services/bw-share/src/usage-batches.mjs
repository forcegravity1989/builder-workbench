import { createHash, randomUUID } from 'node:crypto'
import { link, mkdir, open, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { ShareError } from './errors.mjs'

const DAY_MS = 86_400_000
const ROW_FIELDS = new Set(['id', 'at', 'install', 'user', 'version', 'event', 'attributes'])
const ATTRIBUTES = new Set([
  'action_id',
  'source',
  'outcome',
  'screen',
  'feature_id',
  'count_bucket',
  'bucket_source',
  'trigger',
  'install_cohort',
  'request_kind',
  'launch_source',
  'agent_kind',
  'sample_rate',
  'host_type'
])

function validRow(row) {
  if (!row || typeof row !== 'object' || Object.keys(row).some((k) => !ROW_FIELDS.has(k))) {
    return false
  }
  const bounded = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n
  return (
    bounded(row.id, 64) &&
    bounded(row.install, 64) &&
    bounded(row.version, 64) &&
    bounded(row.at, 40) &&
    Number.isFinite(Date.parse(row.at)) &&
    bounded(row.event, 96) &&
    /^[a-z][a-z0-9_]*$/.test(row.event) &&
    (row.user === undefined || bounded(row.user, 256)) &&
    row.attributes &&
    typeof row.attributes === 'object' &&
    !Array.isArray(row.attributes) &&
    Object.entries(row.attributes).every(
      ([key, v]) =>
        ATTRIBUTES.has(key) &&
        (typeof v === 'number'
          ? Number.isFinite(v)
          : bounded(v, 100) && /^[a-zA-Z0-9_.-]+$/.test(v))
    )
  )
}

export async function storeUsageBatch(dataDir, batch) {
  if (!Array.isArray(batch) || batch.length < 1 || batch.length > 100 || !batch.every(validRow)) {
    throw new ShareError(400, 'invalid_batch', 'Invalid usage events.')
  }
  const day = new Date(batch[0].at).toISOString().slice(0, 10)
  const age = Date.now() - Date.parse(day)
  if (age > 91 * DAY_MS || age < -DAY_MS) {
    throw new ShareError(400, 'invalid_date', 'Usage date out of range.')
  }
  const dir = join(dataDir, 'usage-batches', day)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const content = `${batch.map((row) => JSON.stringify(row)).join('\n')}\n`
  const target = join(dir, `${createHash('sha256').update(content).digest('hex')}.ndjson`)
  const temp = join(dir, `${randomUUID()}.tmp`)
  const file = await open(temp, 'wx', 0o600)
  try {
    try {
      await file.writeFile(content)
      await file.sync()
    } finally {
      await file.close()
    }
    try {
      await link(temp, target)
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error
      }
    }
  } finally {
    await rm(temp, { force: true })
  }
}

export async function sweepUsageBatches(dataDir, now = Date.now()) {
  const root = join(dataDir, 'usage-batches')
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') {
      return
    }
    throw error
  }
  for (const entry of entries) {
    if (
      entry.isDirectory() &&
      /^\d{4}-\d{2}-\d{2}$/.test(entry.name) &&
      Date.parse(entry.name) < now - 91 * DAY_MS
    ) {
      await rm(join(root, entry.name), { recursive: true, force: true })
    }
  }
}

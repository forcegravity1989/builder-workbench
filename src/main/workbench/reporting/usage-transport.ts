import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { ShareServiceError } from '../../artifacts/self-hosted-share-client'
import { nativeShareService } from '../../artifacts/self-hosted-share-runtime'
import type { TelemetryTransport } from '../../telemetry/client'

const unzip = promisify(gunzip)
const MAX_BYTES = 8 * 1024 * 1024
const MAX_AGE = 7 * 86_400_000
const FIELDS = new Set([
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
const response = {
  status: 200,
  text: async () => '{"status":1}',
  json: async () => ({ status: 1 })
}

async function readBatch(body: Parameters<TelemetryTransport['fetch']>[1]['body']) {
  if (!body) {
    return []
  }
  let raw: string
  if (typeof body === 'string') {
    raw = body
  } else {
    const data =
      body instanceof Uint8Array ? Buffer.from(body) : Buffer.from(await body.arrayBuffer())
    raw = (data[0] === 0x1f && data[1] === 0x8b ? await unzip(data) : data).toString('utf8')
  }
  const payload = JSON.parse(raw)
  if (!Array.isArray(payload?.batch)) {
    return []
  }
  return payload.batch.flatMap((row: Record<string, unknown>) => {
    if (
      !row ||
      typeof row.uuid !== 'string' ||
      typeof row.event !== 'string' ||
      typeof row.distinct_id !== 'string' ||
      typeof row.timestamp !== 'string' ||
      !row.properties ||
      typeof row.properties !== 'object'
    ) {
      return []
    }
    const props = row.properties as Record<string, unknown>
    if (typeof props.app_version !== 'string') {
      return []
    }
    const attributes = Object.fromEntries(
      Object.entries(props).filter(
        ([k, v]) =>
          FIELDS.has(k) &&
          (typeof v === 'number' || (typeof v === 'string' && /^[a-zA-Z0-9_.-]{1,100}$/.test(v)))
      )
    )
    const user =
      typeof props.w3_user_name === 'string' ? props.w3_user_name.slice(0, 256) : undefined
    return [
      {
        id: row.uuid,
        event: row.event,
        install: row.distinct_id,
        at: row.timestamp,
        version: props.app_version,
        ...(user ? { user } : {}),
        attributes
      }
    ]
  })
}

export function createUsageTransport(enabled: () => boolean): TelemetryTransport {
  const root = join(getAppEnvironment().getPath('userData'), 'monica-usage-pending')
  let writes = Promise.resolve()
  let sending: Promise<void> | undefined
  let stopped = false
  async function pending() {
    await mkdir(root, { recursive: true, mode: 0o700 })
    const entries = (await readdir(root))
      .filter((name) => /^\d{13}-[\da-f-]{36}\.(json|tmp)$/.test(name))
      .sort()
      .toReversed()
    const files: string[] = []
    let bytes = 0
    for (const entry of entries) {
      const path = join(root, entry)
      const age = Date.now() - Number(entry.slice(0, 13))
      const temporary = entry.endsWith('.tmp')
      const info = await stat(path).catch(() => null)
      if (!info) {
        continue
      }
      bytes += info.size
      if (age > MAX_AGE || bytes > MAX_BYTES || !enabled()) {
        await rm(path, { force: true })
      } else if (!temporary) {
        files.push(path)
      }
    }
    return files.toReversed()
  }
  async function drain() {
    for (const path of await pending()) {
      if (!enabled() || stopped) {
        break
      }
      const batch = await readFile(path, 'utf8')
      try {
        await nativeShareService().uploadUsageBatch(batch)
      } catch (error) {
        if (
          !(error instanceof ShareServiceError) ||
          ![400, 413, 415].includes(error.httpStatus ?? 0)
        ) {
          throw error
        }
        console.warn('[telemetry] discarded a rejected usage batch')
      }
      await rm(path, { force: true })
    }
  }
  let retryTimer: NodeJS.Timeout | undefined
  let retryDelay = 60_000
  let drainRequested = false
  function schedule() {
    drainRequested = true
    if (!sending && !stopped && !retryTimer) {
      drainRequested = false
      sending = drain()
        .then(() => {
          retryDelay = 60_000
        })
        .catch(() => {
          console.warn('[telemetry] deferred usage upload')
          if (!stopped && enabled()) {
            retryTimer = setTimeout(() => {
              retryTimer = undefined
              schedule()
            }, retryDelay)
            retryTimer.unref()
            retryDelay = Math.min(retryDelay * 2, 15 * 60_000)
          }
        })
        .finally(() => {
          sending = undefined
          if (drainRequested && !retryTimer) {
            schedule()
          }
        })
    }
  }
  schedule()
  return {
    async fetch(url, options) {
      if (!url.includes('/batch') || options.method !== 'POST' || !enabled()) {
        return response
      }
      const rows = await readBatch(options.body)
      const write = writes.then(async () => {
        if (!enabled() || !rows.length) {
          return
        }
        await mkdir(root, { recursive: true, mode: 0o700 })
        for (let i = 0; i < rows.length; i += 100) {
          const prefix = join(root, `${Date.now()}-${randomUUID()}`)
          await writeFile(`${prefix}.tmp`, JSON.stringify(rows.slice(i, i + 100)), { mode: 0o600 })
          await rename(`${prefix}.tmp`, `${prefix}.json`)
        }
        await pending()
      })
      writes = write.catch(() => {})
      await write
      schedule()
      return response
    },
    async shutdown(remainingMs) {
      stopped = true
      clearTimeout(retryTimer)
      if (!remainingMs) {
        return
      }
      let deadline: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          writes,
          new Promise<void>((resolve) => {
            deadline = setTimeout(resolve, remainingMs)
          })
        ])
      } finally {
        clearTimeout(deadline)
      }
    }
  }
}

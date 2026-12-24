import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileDurableSync } from '../../filesystem/durable-file-write'
import type { Mentions } from './welink-business'

type Member = { name?: unknown }

function memoryFile(home: string | undefined, group: string) {
  if (!home || !/^\d+$/.test(group)) {
    return
  }
  const folder = join(home, 'memory')
  try {
    if (lstatSync(home).isDirectory() && lstatSync(folder).isDirectory()) {
      return join(folder, `welink-mentions-${group}.json`)
    }
  } catch {
    // Bot home may be unavailable during shutdown.
  }
  return undefined
}

function readMembers(file: string): Map<string, Member> | undefined {
  try {
    if (!lstatSync(file).isFile()) {
      return
    }
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return new Map(Object.entries<Member>(data))
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return new Map()
    }
    // Never overwrite unreadable memory or a partially edited file.
  }
  return undefined
}

// A slow directory must not hold group replies for the full CLI retry window.
async function lookupWithDeadline(
  lookup: (ids: string[]) => Promise<Mentions>,
  ids: string[]
): Promise<Mentions> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      lookup(ids),
      new Promise<Mentions>((resolve) => {
        timer = setTimeout(() => resolve(new Map()), 3000)
      })
    ])
  } catch {
    return new Map()
  } finally {
    clearTimeout(timer)
  }
}

// Only decorate accounts already selected by the caller. Names never determine routing.
export async function rememberedMentions(
  home: string | undefined,
  group: string,
  ids: string[],
  lookup: (ids: string[]) => Promise<Mentions>,
  signal: AbortSignal
): Promise<Mentions> {
  const file = memoryFile(home, group)
  const members = file ? readMembers(file) : undefined
  const names: Mentions = new Map()
  for (const id of ids) {
    const name = members?.get(id)?.name
    if (
      typeof name === 'string' &&
      name.trim() &&
      name.trim() !== id &&
      !/[\p{Cc}]|\/:um_begin/u.test(name)
    ) {
      names.set(id, name.trim())
    }
  }
  const missing = ids.filter((id) => !names.has(id))
  if (missing.length) {
    try {
      const found = await lookupWithDeadline(lookup, missing)
      // Merge with any updates made by the Skill or other conversations during lookup.
      const latest = file && memoryFile(home, group) === file ? readMembers(file) : undefined
      let changed = false
      for (const id of missing) {
        const name = found.get(id)
        if (name && name !== id) {
          names.set(id, name)
        }
        if (latest && (names.has(id) || !latest.has(id))) {
          latest.set(id, { ...latest.get(id), name: names.get(id) })
          changed = true
        }
      }
      if (file && latest && changed && !signal.aborted) {
        writeFileDurableSync(
          `${file}.${randomUUID()}.tmp`,
          file,
          JSON.stringify(Object.fromEntries(latest), null, 2),
          0o600
        )
      }
    } catch {
      // Offline CLI and read-only storage must not suppress a native mention.
    }
  }
  return new Map(ids.map((id) => [id, names.get(id) ?? id]))
}

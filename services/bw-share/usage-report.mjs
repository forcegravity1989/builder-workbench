import { readdir } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'

// Run from a repository checkout with read access to a copy of the private data directory.
const [root, start, end] = process.argv.slice(2)
if (
  !root ||
  !/^\d{4}-\d{2}-\d{2}$/.test(start ?? '') ||
  !/^\d{4}-\d{2}-\d{2}$/.test(end ?? '') ||
  start > end
) {
  throw new Error('Usage: node usage-report.mjs DATA_DIR YYYY-MM-DD YYYY-MM-DD')
}
const catalog = JSON.parse(
  await readFile(
    new URL('../../src/shared/workbench/usage-action-catalog.json', import.meta.url),
    'utf8'
  )
)
const totals = new Map()
const daily = new Map()
const observed = new Set()
const users = new Set()
const installs = new Set()
const unidentified = new Set()
const counts = () => ({ users: new Set(), installs: new Set(), userDays: new Map(), events: 0 })
const userHistory = new Map()
const terminalDays = new Set()
const receivedDays = new Set()
const daysMs = 86_400_000
const windowMs = Date.parse(end) - Date.parse(start) + daysMs
const shift = (date, ms) => new Date(Date.parse(date) + ms).toISOString().slice(0, 10)
let receivedEvents = 0
const rootDir = join(root, 'usage-batches')
const dayOf = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})
function matches(row, action) {
  return (
    row.event === action.sourceEvent &&
    Object.entries(action.match).every(([k, v]) => row.attributes[k] === v) &&
    Object.entries(action.exclude ?? {}).every(([k, v]) => !v.includes(row.attributes[k]))
  )
}
function count(map, key, row) {
  const entry = map.get(key) ?? counts()
  entry.events++
  entry.installs.add(row.install)
  if (row.user) {
    entry.users.add(row.user)
    const days = entry.userDays.get(row.user) ?? new Set()
    days.add(dayOf.format(new Date(row.at)))
    entry.userDays.set(row.user, days)
  }
  map.set(key, entry)
}
const directories = await readdir(rootDir, { withFileTypes: true }).catch((error) => {
  if (error.code === 'ENOENT') {
    return []
  }
  throw error
})
for (const dayDir of directories) {
  if (!dayDir.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(dayDir.name)) {
    continue
  }
  const directory = join(rootDir, dayDir.name)
  for (const file of await readdir(directory)) {
    if (!file.endsWith('.ndjson')) {
      continue
    }
    const lines = createInterface({
      input: createReadStream(join(directory, file)),
      crlfDelay: Infinity
    })
    for await (const line of lines) {
      const row = JSON.parse(line)
      const day = dayOf.format(new Date(row.at))
      const identity = JSON.stringify([row.install, row.id])
      if (day > end || observed.has(identity)) {
        continue
      }
      observed.add(identity)
      const actions = catalog.actions.filter(
        (a) => matches(row, a) || (a.alternateSource && matches(row, a.alternateSource))
      )
      const active =
        row.event === 'meaningful_activity_day' || actions.some((a) => a.actor !== 'system')
      receivedDays.add(day)
      if (active && row.user) {
        const history = userHistory.get(row.user) ?? new Set()
        history.add(day)
        userHistory.set(row.user, history)
      }
      if (day < start) {
        continue
      }
      receivedEvents++
      for (const base of actions) {
        if (base.id === 'terminal.active_day') {
          const installDay = JSON.stringify([row.install, day])
          if (terminalDays.has(installDay)) {
            continue
          }
          terminalDays.add(installDay)
        }
        count(totals, base.id, base.actor === 'system' ? { ...row, user: undefined } : row)
        for (const derived of catalog.actions.filter((a) => a.derivedFrom === base.id)) {
          if (row.attributes.host_type === derived.filter.hostType) {
            count(totals, derived.id, row)
          }
        }
      }
      if (!active) {
        continue
      }
      count(daily, day, row)
      installs.add(row.install)
      if (row.user) {
        users.add(row.user)
      } else {
        unidentified.add(row.install)
      }
    }
  }
}
function cohort(from, to) {
  const active = new Set()
  const first = new Set()
  for (const [user, days] of userHistory) {
    if (![...days].some((day) => day >= from && day <= to)) {
      continue
    }
    active.add(user)
    if (![...days].some((day) => day < from)) {
      first.add(user)
    }
  }
  return { active, first, available: [...receivedDays].some((day) => day >= from && day <= to) }
}
const current = cohort(start, end)
const prior = cohort(shift(start, -windowMs), shift(end, -windowMs))
const previous = cohort(shift(start, -2 * windowMs), shift(end, -2 * windowMs))
function retention(a, b) {
  return a.available && b.available && b.active.size
    ? [...b.active].filter((user) => a.active.has(user)).length / b.active.size
    : null
}
const rate = retention(current, prior)
const previousRate = retention(prior, previous)
console.log(
  JSON.stringify(
    {
      start,
      end,
      timezone: 'Asia/Shanghai',
      receivedEvents,
      firstObservedUsers: current.available ? current.first.size : null,
      returningShareOfPriorUsers: rate,
      delta: {
        activeUsers:
          current.available && prior.available ? current.active.size - prior.active.size : null,
        firstObservedUsers:
          current.available && prior.available ? current.first.size - prior.first.size : null,
        returnPercentagePoints:
          rate === null || previousRate === null ? null : (rate - previousRate) * 100
      },
      activeUsers: receivedEvents ? users.size : null,
      activeInstalls: receivedEvents ? installs.size : null,
      installsWithUnidentifiedActivity: unidentified.size,
      daily: [...daily]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, c]) => ({ day, users: c.users.size, installs: c.installs.size })),
      features: catalog.actions.map((a) => {
        const c = totals.get(a.id)
        return {
          id: a.id,
          name: a.name,
          users: c?.users.size ?? null,
          installs: c?.installs.size ?? null,
          events: c?.events ?? null,
          repeatUsers: c ? [...c.userDays.values()].filter((days) => days.size > 1).length : null
        }
      })
    },
    null,
    2
  )
)

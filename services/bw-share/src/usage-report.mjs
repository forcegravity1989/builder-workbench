import { createHmac, randomBytes } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const catalog = JSON.parse(
  await readFile(new URL('../usage-action-catalog.json', import.meta.url), 'utf8')
)

const personKey = randomBytes(32)
const systemActions = new Set(
  catalog.actions.filter(({ actor }) => actor === 'system').map(({ id }) => id)
)
const humanFeatures = catalog.actions.filter(
  ({ id, derivedFrom, granularity }) =>
    granularity !== 'unavailable' && !systemActions.has(derivedFrom ?? id)
)
const actionsByEvent = new Map()
const derivedByAction = new Map()
for (const action of catalog.actions) {
  for (const event of new Set(
    [action.sourceEvent, action.alternateSource?.sourceEvent].filter(Boolean)
  )) {
    const actions = actionsByEvent.get(event) ?? []
    actions.push(action)
    actionsByEvent.set(event, actions)
  }
  if (action.derivedFrom) {
    const actions = derivedByAction.get(action.derivedFrom) ?? []
    actions.push(action)
    derivedByAction.set(action.derivedFrom, actions)
  }
}

export const DAY_MS = 86_400_000
export const shanghaiDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

export function isUsageDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? '') || !Number.isFinite(Date.parse(day))) {
    return false
  }
  return new Date(Date.parse(day)).toISOString().slice(0, 10) === day
}

async function loadUsageMap(file) {
  const candidates = new Map()
  const aliases = new Map()
  const validName = (name) =>
    typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 256
  if (!file) {
    return { candidates, aliases }
  }
  try {
    const data = JSON.parse(await readFile(file, 'utf8'))
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const table = data.$aliases
      if (table && typeof table === 'object' && !Array.isArray(table)) {
        for (const [alias, name] of Object.entries(table)) {
          // Only direct, explicit aliases. Never follow chains or cycles.
          if (
            validName(alias) &&
            alias === alias.trim() &&
            validName(name) &&
            !Object.hasOwn(table, name.trim())
          ) {
            aliases.set(alias, name.trim())
          }
        }
      }
      for (const [install, names] of Object.entries(data)) {
        if (Array.isArray(names) && names.length && names.every(validName)) {
          const normalized = names.map((name) => aliases.get(name.trim()) ?? name.trim())
          if (normalized.every((name) => name === normalized[0])) {
            candidates.set(install, normalized[0])
          }
        }
      }
    }
  } catch {
    // The optional file may be absent or unavailable during rotation.
  }
  return { candidates, aliases }
}

export async function readUsageReport(
  root,
  start,
  end,
  { profiles = false, person, usageMapFile } = {}
) {
  const { candidates, aliases } = await loadUsageMap(usageMapFile)
  const people = new Map()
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
  const daysMs = DAY_MS
  const windowMs = Date.parse(end) - Date.parse(start) + daysMs
  const shift = (date, ms) => new Date(Date.parse(date) + ms).toISOString().slice(0, 10)
  const priorStart = shift(start, -windowMs)
  const priorEnd = shift(end, -windowMs)
  const priorFeatures = new Set()
  let receivedEvents = 0
  const rootDir = join(root, 'usage-batches')
  function matches(row, action) {
    return (
      row.event === action.sourceEvent &&
      Object.entries(action.match).every(([k, v]) => row.attributes[k] === v) &&
      Object.entries(action.exclude ?? {}).every(([k, v]) => !v.includes(row.attributes[k]))
    )
  }
  function count(map, key, row, day) {
    const entry = map.get(key) ?? counts()
    entry.events++
    entry.installs.add(row.install)
    if (row.user) {
      entry.users.add(row.user)
      const days = entry.userDays.get(row.user) ?? new Set()
      days.add(day)
      entry.userDays.set(row.user, days)
    }
    map.set(key, entry)
  }
  async function readWhileRetained(read) {
    try {
      return await read()
    } catch (error) {
      if (error.code === 'ENOENT') {
        return undefined
      }
      throw error
    }
  }
  async function* usageRows() {
    const sharedStarts = new Map()
    const unattributedStarts = []
    const startKey = (row) => JSON.stringify([row.install, row.user, row.at])
    const directories =
      (await readWhileRetained(() => readdir(rootDir, { withFileTypes: true }))) ?? []
    for (const dayDir of directories) {
      if (!dayDir.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(dayDir.name)) {
        continue
      }
      const directory = join(rootDir, dayDir.name)
      for (const file of (await readWhileRetained(() => readdir(directory))) ?? []) {
        if (!file.endsWith('.ndjson')) {
          continue
        }
        const batch = await readWhileRetained(() => readFile(join(directory, file), 'utf8'))
        for (const line of batch?.trim().split('\n') ?? []) {
          const row = JSON.parse(line)
          const user = aliases.get(row.user) ?? row.user
          // Even a later observation outside the selected window can disprove a mapping.
          if (user && candidates.get(row.install) !== user) {
            candidates.delete(row.install)
          }
          const day = shanghaiDay.format(new Date(row.at))
          const identity = JSON.stringify([row.install, row.id])
          if (day > end || observed.has(identity)) {
            continue
          }
          observed.add(identity)
          const actions = (actionsByEvent.get(row.event) ?? []).filter(
            (a) => matches(row, a) || (a.alternateSource && matches(row, a.alternateSource))
          )
          if (actions.some(({ id }) => id === 'session.create_unattributed')) {
            unattributedStarts.push({ row, day, actions })
            continue
          }
          if (
            row.event === 'bw_usage_action' &&
            actions.some(({ id }) => id === 'session.create') &&
            row.attributes.host_type === 'shared'
          ) {
            const key = startKey(row)
            sharedStarts.set(key, (sharedStarts.get(key) ?? 0) + 1)
          }
          yield { row, day, actions }
        }
      }
    }
    // Historical rows lack a shared operation ID. Pair only identical timestamps,
    // one for one, even when the counterpart arrives later or in another batch.
    for (const { row, day, actions } of unattributedStarts) {
      const key = startKey(row)
      const remaining = sharedStarts.get(key) ?? 0
      if (remaining > 0) {
        sharedStarts.set(key, remaining - 1)
        yield {
          row,
          day,
          actions: actions.filter(({ id }) => id !== 'session.create_unattributed')
        }
      } else {
        yield { row, day, actions }
      }
    }
  }
  async function* attributedRows() {
    const pending = []
    for await (const item of usageRows()) {
      // Keep historical session pairing on the original event identity.
      if (aliases.has(item.row.user)) {
        item.row.user = aliases.get(item.row.user)
      }
      // Preserve first-observed terminal attribution even if this row is deferred.
      if (item.actions.some(({ id }) => id === 'terminal.active_day')) {
        const key = JSON.stringify([item.row.install, item.day])
        item.repeatTerminal = terminalDays.has(key)
        terminalDays.add(key)
      }
      if (!item.row.user && candidates.has(item.row.install)) {
        pending.push(item)
      } else {
        yield item
      }
    }
    // Wait for the complete retained history before attributing anonymous events.
    for (const item of pending) {
      const user = candidates.get(item.row.install)
      if (user) {
        item.row.user = user
      }
      yield { ...item, inferred: Boolean(user) }
    }
  }
  let hasInferredActivity = false
  for await (const { row, day, actions, inferred, repeatTerminal } of attributedRows()) {
    const active =
      row.event === 'meaningful_activity_day' || actions.some((a) => a.actor !== 'system')
    if (inferred && (active || (day >= start && row.event === 'agent_error'))) {
      hasInferredActivity = true
    }
    receivedDays.add(day)
    if (active && row.user) {
      const history = userHistory.get(row.user) ?? new Set()
      history.add(day)
      userHistory.set(row.user, history)
    }
    if (day < start) {
      if (profiles && day >= priorStart && day <= priorEnd) {
        for (const base of actions) {
          if (systemActions.has(base.id)) {
            continue
          }
          priorFeatures.add(base.id)
          for (const derived of derivedByAction.get(base.id) ?? []) {
            if (row.attributes.host_type === derived.filter.hostType) {
              priorFeatures.add(derived.id)
            }
          }
        }
      }
      continue
    }
    receivedEvents++
    const profile =
      profiles && row.user && (active || row.event === 'agent_error')
        ? getProfile(row.user)
        : undefined
    if (profile && inferred) {
      profile.inferred = true
    }
    if (profile && active) {
      profile.days.add(day)
      profile.installs.add(row.install)
      profile.versions.add(row.version)
      profile.last = Math.max(profile.last, Date.parse(row.at))
    }
    if (profile && row.event === 'agent_error') {
      profile.errors++
      if (profile.key === person) {
        profile.timeline.push({
          at: row.at,
          version: row.version,
          inferred,
          error: true,
          agent: row.attributes.agent_kind
        })
      }
    }
    let actionLogged = false
    for (const base of actions) {
      if (base.id === 'terminal.active_day' && repeatTerminal) {
        continue
      }
      count(totals, base.id, base.actor === 'system' ? { ...row, user: undefined } : row, day)
      if (profile && base.actor !== 'system') {
        countProfileAction(profile, base, row, inferred)
        if (!actionLogged) {
          profile.actions++
          actionLogged = true
        }
      }
      for (const derived of derivedByAction.get(base.id) ?? []) {
        if (row.attributes.host_type === derived.filter.hostType) {
          count(totals, derived.id, row, day)
          if (profile && base.actor !== 'system') {
            countProfileAction(profile, derived, row)
          }
        }
      }
    }
    if (!active) {
      continue
    }
    count(daily, day, row, day)
    installs.add(row.install)
    if (row.user) {
      users.add(row.user)
    } else {
      unidentified.add(row.install)
    }
  }
  function getProfile(user) {
    if (!people.has(user)) {
      people.set(user, {
        user,
        key: createHmac('sha256', personKey).update(user).digest('hex'),
        days: new Set(),
        versions: new Set(),
        installs: new Set(),
        features: new Map(),
        actions: 0,
        errors: 0,
        last: 0,
        timeline: []
      })
    }
    return people.get(user)
  }

  function countProfileAction(profile, action, row, inferred) {
    const feature = profile.features.get(action.id) ?? { count: 0, versions: new Set() }
    feature.count++
    feature.versions.add(row.version)
    profile.features.set(action.id, feature)
    if (profile.key === person && !action.derivedFrom) {
      profile.timeline.push({ inferred, at: row.at, version: row.version, feature: action.name })
    }
  }

  const dataAvailableFrom = [...receivedDays].sort()[0] ?? null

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
    return {
      active,
      first,
      available:
        dataAvailableFrom !== null &&
        from >= dataAvailableFrom &&
        [...receivedDays].some((day) => day >= from && day <= to)
    }
  }
  const current = cohort(start, end)
  const prior = cohort(priorStart, priorEnd)
  const previous = cohort(shift(start, -2 * windowMs), shift(end, -2 * windowMs))
  function retention(a, b) {
    return a.available && b.available && b.active.size
      ? [...b.active].filter((user) => a.active.has(user)).length / b.active.size
      : null
  }
  const rate = retention(current, prior)
  const previousRate = retention(prior, previous)
  return {
    start,
    end,
    timezone: 'Asia/Shanghai',
    ...(hasInferredActivity && { hasInferredActivity }),
    receivedEvents,
    dataAvailableFrom,
    firstObservedUsers: receivedEvents ? current.first.size : null,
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
    ...(profiles && {
      people: [...people.values()]
        .filter((profile) => profile.days.size)
        .map((profile) => ({
          ...profile,
          first: [...userHistory.get(profile.user)].sort()[0]
        })),
      dailyFirst: [...userHistory.values()].reduce((byDay, history) => {
        const day = [...history].sort()[0]
        byDay.set(day, (byDay.get(day) ?? 0) + 1)
        return byDay
      }, new Map()),
      humanFeatureIds: humanFeatures.map(({ id }) => id),
      priorFeatures:
        prior.available && current.available
          ? humanFeatures.filter(({ id }) => priorFeatures.has(id)).length
          : null,
      repeatUsers: [...people.values()].filter((profile) => profile.days.size > 1).length,
      priorRepeatUsers:
        prior.available && current.available
          ? [...prior.active].filter(
              (user) =>
                [...userHistory.get(user)].filter((day) => day >= priorStart && day <= priorEnd)
                  .length > 1
            ).length
          : null
    }),
    daily: [...daily]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, c]) => ({ day, users: c.users.size, installs: c.installs.size })),
    features: catalog.actions.map((a) => {
      const c = totals.get(a.id)
      return {
        id: a.id,
        name: a.name,
        category: a.category,
        granularity: a.granularity,
        users: c?.users.size ?? null,
        installs: c?.installs.size ?? null,
        events: c?.events ?? null,
        repeatUsers: c ? [...c.userDays.values()].filter((days) => days.size > 1).length : null
      }
    })
  }
}

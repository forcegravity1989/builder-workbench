import '../../../ref/orca-customizations/behaviors.js'

type Point = {
  label: string
  type: string
  origin: string
  expected: string
  source: string
  owner: string
  exit: string
  conditions?: Record<string, string>
}

// behaviors.js supplies the same two globals to the HTML matrix and Playwright.
declare const monicaBehaviors: string
declare const monicaBehaviorDisplay: Record<
  string,
  { feature: string; changes: Record<string, Point> }
>

type Steps = Record<string, string | string[]>

// Keep a single test number when one verified step protects multiple W rows.
export function pointNotes(
  behavior: string,
  scope: string[] | Steps,
  related: Record<string, Steps> = {}
) {
  const groups = [rowNotes(behavior, scope)]
  for (const [id, steps] of Object.entries(related)) {
    if (id === behavior) {
      throw new Error(`同一行为请合并条件 ${id}`)
    }
    groups.push(rowNotes(id, steps))
  }
  if (groups.length === 1) {
    return groups[0]
  }
  const notes = groups.flat()
  const labels = new Set(['模块', '改动类型', '改动依据', '关联操作'])
  return [
    ...notes.filter((note) => !labels.has(note.type)),
    ...Array.from(labels, (type) => ({
      type,
      description: [
        ...new Set(notes.filter((n) => n.type === type).map((n) => n.description))
      ].join('　')
    }))
  ]
}

function rowNotes(behavior: string, scope: string[] | Steps) {
  const bindings = Array.isArray(scope) ? [] : Object.entries(scope)
  const keys = Array.isArray(scope) ? scope : [...new Set(bindings.map(([id]) => id.split('/')[0]))]
  const row = monicaBehaviors.split('\n').find((line) => line.startsWith(`${behavior}\t`))
  const item = monicaBehaviorDisplay[behavior]
  if (
    !row ||
    !item?.feature ||
    !item.changes ||
    !keys.length ||
    new Set(keys).size !== keys.length
  ) {
    throw new Error(`修改点关联无效 ${behavior}`)
  }
  const fields = row.split('\t')
  const sources = fields[7].split(' ')
  const points = keys.map((id) => {
    const point = item.changes[id]
    if (
      !point?.label ||
      !point.type ||
      !point.origin ||
      !point.expected ||
      !point.owner ||
      !point.exit ||
      !sources.includes(point.source)
    ) {
      throw new Error(`修改点或依据缺失 ${behavior}/${id}`)
    }
    return point
  })
  const conditions = bindings.map(([path, action]) => {
    const [key, name] = path.split('/')
    const criteria = item.changes[key].conditions
    const valid = criteria
      ? path === `${key}/${name}` && name && Object.hasOwn(criteria, name)
      : path === key
    const steps = Array.isArray(action) ? action : [action]
    if (
      !valid ||
      !steps.length ||
      !steps.every((s) => s.trim()) ||
      new Set(steps).size !== steps.length
    ) {
      throw new Error(`无效验收条件或操作 ${behavior}/${path}`)
    }
    return { type: `验收条件/${behavior}/${path}`, description: JSON.stringify(steps) }
  })
  return [
    ...conditions,
    { type: '模块', description: `${fields[1]} / ${item.feature}` },
    { type: '改动类型', description: [...new Set(points.map((p) => p.type))].join('、') },
    {
      type: '改动依据',
      description: points
        .map(({ label, origin, source }) => {
          const ref = /^\d+$/.test(source) ? `#${source}` : source
          return `${label} · ${origin} ${ref}`
        })
        .join('　')
    },
    ...keys.map((key) => ({ type: '修改点', description: `${behavior}/${key}` })),
    ...points.map((p, i) => ({
      type: `判据/${behavior}/${keys[i]}`,
      description: JSON.stringify([p.label, p.expected, p.conditions ?? {}])
    })),
    { type: '关联操作', description: points.map((p) => p.label).join('、') }
  ]
}

import '../../../ref/orca-customizations/behaviors.js'

type Point = {
  label: string
  type: string
  origin: string
  expected: string
  source: string
  owner: string
  exit: string
}

// behaviors.js supplies the same two globals to the HTML matrix and Playwright.
declare const monicaBehaviors: string
declare const monicaBehaviorDisplay: Record<
  string,
  { feature: string; changes: Record<string, Point> }
>

// Keep point IDs independent of test numbers. One gesture can check several actions.
export function pointNotes(behavior: string, keys: string[]) {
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
  return [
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
      description: JSON.stringify([p.label, p.expected])
    })),
    { type: '关联操作', description: points.map((p) => p.label).join('、') }
  ]
}

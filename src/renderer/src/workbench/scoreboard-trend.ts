export type TrendPolarity = 'lower' | 'higher' | 'neutral'

export type TrendPoint = {
  index: number
  label: string
  value: number
}

export type TrendSummary = {
  polarity: TrendPolarity
  validCount: number
  totalCount: number
  baseline: TrendPoint | null
  previous: TrendPoint | null
  latest: TrendPoint | null
  wowDelta: number | null
  wowText: string | null
  wowTone: 'good' | 'warn' | 'neutral'
  baselineText: string | null
  min: number | null
  max: number | null
}

export type TrendGeometryPoint = {
  index: number
  x: number
  y: number
  value: number
}

export type TrendSegment = {
  points: TrendGeometryPoint[]
  linePath: string
  areaPath: string
}

export type TrendGeometry = {
  points: (TrendGeometryPoint | null)[]
  segments: TrendSegment[]
  min: number
  max: number
  baselineY: number
}

const LOWER_TARGET_RE = /^(?:≤|<=|<)/
const HIGHER_TARGET_RE = /^(?:≥|>=|>)/
const LOWER_DEF_RE = /越短越好|越低越好|越小越好|越少越好/
const HIGHER_DEF_RE = /越高越好|越大越好|越多越好|越快越好/

/**
 * Derive optimization direction from explicit target comparator first, then metric
 * definition wording. Returns neutral when direction cannot be established honestly.
 */
export function inferTrendPolarity(defText: string, target?: string): TrendPolarity {
  const trimmedTarget = target?.trim() ?? ''
  if (LOWER_TARGET_RE.test(trimmedTarget)) {
    return 'lower'
  }
  if (HIGHER_TARGET_RE.test(trimmedTarget)) {
    return 'higher'
  }
  if (LOWER_DEF_RE.test(defText)) {
    return 'lower'
  }
  if (HIGHER_DEF_RE.test(defText)) {
    return 'higher'
  }
  return 'neutral'
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

export function formatDelta(delta: number, unit: string): string {
  const rounded = round1(delta)
  if (rounded === 0) {
    return '持平'
  }
  const sign = rounded > 0 ? '+' : ''
  return `${sign}${rounded}${unit}`
}

function toneForDelta(delta: number, polarity: TrendPolarity): 'good' | 'warn' | 'neutral' {
  const rounded = round1(delta)
  if (rounded === 0 || polarity === 'neutral') {
    return 'neutral'
  }
  if (polarity === 'lower') {
    return rounded < 0 ? 'good' : 'warn'
  }
  return rounded > 0 ? 'good' : 'warn'
}

/**
 * Pure trend summary for a weekly/daily series:
 * - baseline = first real reading in the visible window (BSC C2: no manual baseline field)
 * - previous / latest = last two real readings for WoW comparison
 * - missing buckets are never zero-filled or carried forward.
 */
export function summarizeTrend(
  values: (number | null)[],
  labels: string[],
  unit: string,
  defText: string,
  target?: string
): TrendSummary {
  const polarity = inferTrendPolarity(defText, target)
  const valid: TrendPoint[] = []
  for (let index = 0; index < values.length; index++) {
    const value = values[index]
    if (value !== null && Number.isFinite(value)) {
      valid.push({ index, label: labels[index] ?? '', value })
    }
  }
  const baseline = valid[0] ?? null
  const latest = valid.at(-1) ?? null
  const previous = valid.length >= 2 ? (valid.at(-2) ?? null) : null
  const wowDelta = latest && previous ? round1(latest.value - previous.value) : null
  const wowText = wowDelta === null ? null : formatDelta(wowDelta, unit)
  const wowTone = wowDelta === null ? 'neutral' : toneForDelta(wowDelta, polarity)
  const baselineText =
    baseline && valid.length >= 2 ? `起点 ${round1(baseline.value)}${unit}` : null
  const nums = valid.map((point) => point.value)
  return {
    polarity,
    validCount: valid.length,
    totalCount: values.length,
    baseline,
    previous,
    latest,
    wowDelta,
    wowText,
    wowTone,
    baselineText,
    min: nums.length > 0 ? Math.min(...nums) : null,
    max: nums.length > 0 ? Math.max(...nums) : null
  }
}

/**
 * Compute SVG coordinates and contiguous line/area segments.
 * Null buckets split segments so missing weeks stay visually disconnected.
 */
export function computeTrendGeometry(
  values: (number | null)[],
  width: number,
  height: number,
  padTop = 10,
  padBottom = 8
): TrendGeometry {
  const count = values.length
  const baselineY = height - padBottom
  const plotHeight = Math.max(1, baselineY - padTop)
  const validValues = values.filter((v): v is number => v !== null && Number.isFinite(v))

  if (count === 0 || validValues.length === 0) {
    return {
      points: values.map(() => null),
      segments: [],
      min: 0,
      max: 0,
      baselineY
    }
  }

  const rawMin = Math.min(...validValues)
  const rawMax = Math.max(...validValues)
  const min = rawMin > 0 && rawMax > 0 ? Math.min(0, rawMin) : rawMin
  const max = rawMax === min ? min + 1 : rawMax
  const span = max - min

  const points: (TrendGeometryPoint | null)[] = values.map((value, index) => {
    if (value === null || !Number.isFinite(value)) {
      return null
    }
    const x = ((index + 0.5) / count) * width
    const ratio = rawMax === rawMin ? 0.55 : (value - min) / span
    const y = baselineY - ratio * plotHeight
    return {
      index,
      x: round1(x),
      y: round1(y),
      value
    }
  })

  const segments: TrendSegment[] = []
  let current: TrendGeometryPoint[] = []
  const flush = () => {
    if (current.length === 0) {
      return
    }
    const linePath = current.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`).join(' ')
    const first = current[0]
    const last = current.at(-1)!
    const areaPath =
      current.length >= 2 ? `${linePath} L ${last.x} ${baselineY} L ${first.x} ${baselineY} Z` : ''
    segments.push({ points: current, linePath, areaPath })
    current = []
  }

  for (const point of points) {
    if (point) {
      current.push(point)
    } else {
      flush()
    }
  }
  flush()

  return {
    points,
    segments,
    min: rawMin,
    max: rawMax,
    baselineY
  }
}

/** Decide which X-axis week ticks to label so multi-week charts remain clean and readable. */
export function visibleTickIndices(count: number): Set<number> {
  if (count <= 6) {
    return new Set(Array.from({ length: count }, (_, index) => index))
  }
  const indices = new Set<number>([0, count - 1])
  const step = count <= 10 ? 2 : 3
  for (let index = step; index < count - 1; index += step) {
    if (count - 1 - index >= 2) {
      indices.add(index)
    }
  }
  return indices
}

export type ScorecardCellTone = 'good' | 'warn' | 'alert' | 'neutral' | 'missing'

const TARGET_EXPR_RE = /^(≥|>=|≤|<=|>|<|=)\s*(-?\d+(?:\.\d+)?)\s*(\S*)$/

/**
 * Derive pastel heatmap cell tone strictly from value vs configured target:
 * - missing value -> 'missing' (gray "—", never green)
 * - no target or unparseable target -> 'neutral' (crisp neutral pill, never fake pass/fail)
 * - explicit comparator target -> 'good' (met), 'warn' (near threshold), 'alert' (off target)
 */
export function scorecardCellTone(
  value: number | null,
  target: string | undefined,
  unit: string
): ScorecardCellTone {
  if (value === null || !Number.isFinite(value)) {
    return 'missing'
  }
  const trimmed = target?.trim() ?? ''
  if (!trimmed) {
    return 'neutral'
  }
  const match = TARGET_EXPR_RE.exec(trimmed)
  if (!match || (match[3] && match[3] !== unit.trim())) {
    return 'neutral'
  }
  const op = match[1]
  const bound = Number(match[2])
  const margin = bound === 0 ? 1 : Math.abs(bound) * 0.2
  switch (op) {
    case '≤':
    case '<=':
      if (value <= bound) {
        return 'good'
      }
      return value <= bound + margin ? 'warn' : 'alert'
    case '<':
      if (value < bound) {
        return 'good'
      }
      return value <= bound + margin ? 'warn' : 'alert'
    case '≥':
    case '>=':
      if (value >= bound) {
        return 'good'
      }
      return value >= bound - margin ? 'warn' : 'alert'
    case '>':
      if (value > bound) {
        return 'good'
      }
      return value >= bound - margin ? 'warn' : 'alert'
    default:
      return value === bound ? 'good' : 'alert'
  }
}

/** Compact cell number for 13-week heatmap grid: integer stays integer, decimal trims trailing .0. */
export function formatCompactCellValue(value: number): string {
  const rounded = round1(value)
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

/** Short week header for heatmap columns: "2026-W39" -> "39", "2026-W04" -> "04". */
export function weekNumberHeader(label: string): string {
  const match = /W(\d{1,2})$/.exec(label)
  return match ? match[1] : label
}

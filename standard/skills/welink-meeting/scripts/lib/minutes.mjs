import { createHash } from 'node:crypto'

function stable(value) {
  if (Array.isArray(value)) {
    return value.map(stable)
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stable(value[key])])
    )
  }
  return value
}

export function minutesToken(enMeetingId, draft) {
  return createHash('sha256')
    .update(JSON.stringify(stable({ enMeetingId, draft })))
    .digest('hex')
    .slice(0, 12)
}

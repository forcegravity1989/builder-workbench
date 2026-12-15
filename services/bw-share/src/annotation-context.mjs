// Only public view identifiers belong in an annotation. Never copy arbitrary application state.
export function reviewContext(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  const context = {}
  for (const key of ['page', 'tab', 'modal', 'drawer', 'step']) {
    if (!Object.hasOwn(value, key)) {
      continue
    }
    const id = value[key]
    if (id !== null && (typeof id !== 'string' || !/^[\p{L}\p{N}_.-]{1,64}$/u.test(id))) {
      return undefined
    }
    context[key] = id
  }
  return Object.keys(context).length ? context : undefined
}

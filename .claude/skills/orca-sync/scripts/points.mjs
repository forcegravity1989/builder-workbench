import assert from 'node:assert/strict'

// A test linked to a point need not exercise every entry to that point.
export function requirements(row) {
  if (!row.verified) {
    return [{ key: row.id, expected: null }]
  }
  return Object.entries(row.changes).flatMap(([point, change]) => {
    const key = `${row.id}/${point}`
    const common = { expected: change.expected, dependencies: change.dependencies }
    if (change.conditions === undefined) {
      return [{ key, ...common }]
    }
    const conditions = change.conditions
    assert(
      conditions &&
        typeof conditions === 'object' &&
        !Array.isArray(conditions) &&
        Object.keys(conditions).length,
      `需要带稳定键的条件表 ${key}`
    )
    return Object.entries(conditions).map(([name, condition]) => {
      assert(/^[a-zA-Z][a-zA-Z0-9-]*$/.test(name) && condition, `无效条件 ${key}`)
      return { ...common, key: `${key}/${name}`, condition }
    })
  })
}

export function validateProof(row, proof, run, complete = true) {
  assert(row.verified && Array.isArray(proof) && proof.length, '整项实测须先核实 W 并逐条件举证')
  const keys = new Set(requirements(row).map((r) => r.key))
  const used = new Map()
  for (const { key, checks, observation, visual, sharedBasis } of proof) {
    assert(keys.delete(key), `重复或未知条件 ${key}`)
    assert(
      Array.isArray(checks) &&
        new Set(checks).size === checks.length &&
        checks.length &&
        checks.every(
          (label) =>
            typeof label === 'string' &&
            label.trim() &&
            run?.checks?.filter((c) => c.label === label && typeof c.ok === 'boolean').length === 1
        ),
      `缺本轮唯一断言 ${key}`
    )
    for (const label of checks) {
      const previous = used.get(label) ?? new Set()
      if (previous.size) {
        assert(
          typeof sharedBasis === 'string' &&
            sharedBasis.trim() &&
            !previous.has(observation?.trim()),
          `复用断言须说明如何独立验证 ${key}`
        )
      }
      previous.add(observation?.trim())
      used.set(label, previous)
    }
    assert(
      [observation, visual].every((v) => typeof v === 'string' && v.trim()),
      `缺独立读回或画面核对 ${key}`
    )
  }
  if (complete) {
    assert(!keys.size, `缺少必要条件 ${[...keys].join(',')}`)
  }
}

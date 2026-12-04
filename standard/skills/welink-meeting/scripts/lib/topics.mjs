function memberKey(members) {
  return [...new Set((members || []).map((item) => String(item).trim()).filter(Boolean))].sort()
}

function sameMembers(left, right) {
  const a = memberKey(left)
  const b = memberKey(right)
  return a.length === b.length && a.every((item, index) => item === b[index])
}

function duplicateName(topics) {
  const names = topics.map((topic) => topic.name)
  return names.find((name, index) => names.indexOf(name) !== index) || null
}

export function diffTopics(current, desired) {
  const currentDup = duplicateName(current)
  const desiredDup = duplicateName(desired)
  if (currentDup || desiredDup) {
    return { ok: false, reason: `议题名称重复：${currentDup || desiredDup}` }
  }
  const byName = new Map(current.map((topic) => [topic.name, topic]))
  const desiredNames = new Set(desired.map((topic) => topic.name))
  const creates = []
  const updates = []
  const unchanged = []
  for (const topic of desired) {
    const existing = byName.get(topic.name)
    if (!existing) {
      creates.push(topic)
      continue
    }
    if (existing.category !== topic.category || !sameMembers(existing.members, topic.members)) {
      updates.push({ ...topic, topicId: existing.topicId })
    } else {
      unchanged.push({ ...topic, topicId: existing.topicId })
    }
  }
  const deletes = current.filter((topic) => !desiredNames.has(topic.name))
  const changed = creates.length + updates.length + deletes.length > 0
  return { ok: true, creates, updates, deletes, unchanged, changed }
}

export function changeNotice(subject, diff) {
  if (!diff?.ok || !diff.changed) {
    return null
  }
  const lines = [`${subject} 议题有变化`]
  for (const topic of diff.creates) {
    lines.push(`新增：${topic.name}`)
  }
  for (const topic of diff.updates) {
    lines.push(`更新：${topic.name}`)
  }
  for (const topic of diff.deletes) {
    lines.push(`删除：${topic.name}`)
  }
  return lines.join('\n')
}

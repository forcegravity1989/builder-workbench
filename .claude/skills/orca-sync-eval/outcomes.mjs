// A positive script result is evidence for its assertions only. Compare full behaviours
// only after an independent review of the same evidence and the frozen expectation.
export function assessment({ catalogIds, results, evidenceIds }, runs, stage) {
  const byId = {}
  const counts = {}
  const manual = []
  const omissions = []
  for (const id of catalogIds) {
    const run = runs[id]?.[stage]
    const item = results[stage]?.[id]
    const observed = Boolean(run?.checks?.length && !run.invalid)
    const full =
      observed &&
      !run.partial &&
      !run.block &&
      !run.issues?.length &&
      run.shots.length > 0 &&
      item?.coverage === '完整实测' &&
      !item.manual &&
      !(id === 'M091' && run.topology !== 'physical')
    let status = evidenceIds?.[stage] && !evidenceIds[stage].includes(id) ? '无实测原件' : '待检视'
    if (item?.manual) {
      manual.push(id)
      status = '待人工'
    } else if (full && !item.cause && run.status === '通过' && item.verdict === '未发现遗漏') {
      status = '整项通过'
    } else if (
      full &&
      run.status === '失败' &&
      run.checks.some((c) => c.ok === false) &&
      ((item.cause === '既有缺口' && item.verdict === '未发现遗漏') ||
        (stage !== 'base' && item.cause === '新增回退' && item.verdict === '同步遗漏'))
    ) {
      status = '整项失败'
    } else if (
      item?.coverage === '源码快检' &&
      !item.cause &&
      run?.status !== '失败' &&
      !run?.checks?.some((c) => c.ok === false) &&
      item.verdict === '未发现遗漏'
    ) {
      status = '仅源码未见遗漏'
    } else if (item) {
      status = observed ? '部分实测' : '待核实'
    }
    if (item?.verdict === '同步遗漏') {
      omissions.push(id)
    }
    byId[id] = status
    counts[status] = (counts[status] ?? 0) + 1
  }
  const measured = (counts['整项通过'] ?? 0) + (counts['整项失败'] ?? 0)
  return {
    byId,
    counts,
    manual,
    omissions,
    measured,
    checked: measured + (counts['仅源码未见遗漏'] ?? 0)
  }
}
export function retention(assessmentByStage, stage, classification, comparable) {
  const baseline = assessmentByStage.base?.byId ?? {}
  const next = assessmentByStage[stage]?.byId ?? {}
  const base = Object.keys(baseline).filter((id) => baseline[id] === '整项通过')
  const kept = base.filter((id) => next[id] === '整项通过' && classification[id] === '保持')
  const lost = base.filter(
    (id) =>
      next[id] === '整项失败' &&
      assessmentByStage[stage].omissions.includes(id) &&
      classification[id] === '疑似新增回退'
  )
  const pending = base.filter((id) => !kept.includes(id) && !lost.includes(id))
  const rate =
    comparable && base.length && !pending.length
      ? Math.round((kept.length / base.length) * 1000) / 10
      : null
  return { base, kept, lost, pending, rate }
}

export async function runCheck(ctx, label, fn) {
  ctx.step(label)
  let observations
  try {
    await fn((actual) => {
      observations = actual
    })
    ctx.check(label, true, observations)
  } catch (error) {
    ctx.check(label, false, observations)
    ctx.issue(label, error)
    await ctx.shot(`${label} · 失败`)
    await ctx.page.keyboard.press('Escape').catch(() => {})
    return false
  }
  return true
}

export function observeSidebarHighlights() {
  window.__sidebarHighlightSamples = []
  const a = 'data-scroll-reveal-highlight'
  const highlightedRow = `[role=option][data-worktree-id][${a}="true"]`
  const sample = (el, from) => {
    if (el.matches?.('[role=option][data-worktree-id]')) {
      window.__sidebarHighlightSamples.push({
        id: el.dataset.worktreeId,
        from,
        to: el.getAttribute(a),
        ms: performance.now()
      })
    }
  }
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        sample(record.target, record.oldValue)
      }
      for (const node of record.addedNodes) {
        if (node.matches?.(highlightedRow)) {
          sample(node, null)
        }
        node.querySelectorAll?.(highlightedRow).forEach((el) => sample(el, null))
      }
    }
  }).observe(document.body, {
    childList: true,
    attributes: true,
    attributeFilter: [a],
    attributeOldValue: true,
    subtree: true
  })
}

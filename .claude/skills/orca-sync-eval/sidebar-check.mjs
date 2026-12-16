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

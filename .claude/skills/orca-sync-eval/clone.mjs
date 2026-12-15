import { existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { clicks, requireFixture, until } from './support.mjs'

function gitExit(trace, url, start) {
  const events = readFileSync(trace, 'utf8')
    .split('\n')
    .flatMap((line) => {
      try {
        return [JSON.parse(line)]
      } catch {
        return []
      }
    })
  const clones = events.filter(
    (e) =>
      e.event === 'start' &&
      Date.parse(e.time) >= start &&
      e.argv.includes('clone') &&
      e.argv.includes(url)
  )
  requireFixture(clones.length === 1, '未唯一匹配测试仓 git clone 的 Trace2 记录')
  const exit = events.find((e) => e.sid === clones[0].sid && e.event === 'exit')
  requireFixture(exit && exit.code === 0, '未确认 git clone 成功退出')
  return Date.parse(exit.time)
}

export async function clone(ctx, c) {
  const { page } = ctx
  requireFixture(
    c.trace &&
      c.url &&
      c.parent &&
      c.folder &&
      /^[a-f0-9]{40}$/.test(c.head) &&
      path.basename(c.folder) === c.folder,
    '需要专用测试仓、目标和 Trace2 路径'
  )
  const destination = path.resolve(c.parent, c.folder)
  requireFixture(!existsSync(destination) && existsSync(c.parent), '克隆目标必须尚不存在')
  const count = () =>
    page.evaluate(
      async (dest) =>
        (await window.api.repos.list()).filter(
          (r) => r.path.replaceAll('\\', '/').toLowerCase() === dest
        ).length,
      destination.replaceAll('\\', '/').toLowerCase()
    )
  requireFixture((await count()) === 0, '测试仓已登记')
  ctx.step('项目墙 → 克隆到本机 → 填写测试仓和父目录')
  await clicks(page, c.open)
  const dialog = page
    .getByRole('dialog')
    .filter({ has: page.getByPlaceholder('https://github.com/user/repo.git') })
  const fields = dialog.locator('input')
  await fields.nth(0).fill(c.url)
  await fields.nth(1).fill(c.parent)
  if ((await fields.count()) === 3) {
    await fields.nth(2).fill(c.folder)
  }
  await page.bringToFront()
  await ctx.shot('提交前', dialog)
  const start = Date.now()
  ctx.step('观察 Git 百分比、完成提示、导入和关窗')
  const observer = await dialog.evaluateHandle((node, dest) => {
    const samples = []
    let maxGap = 0
    let lastFrame = Date.now()
    const observe = () => {
      const text = node.innerText
      const open = node.isConnected && node.getAttribute('data-state') !== 'closed'
      const state = {
        open,
        percent: text.includes('100%'),
        finishing: text.includes('正在完成克隆'),
        importing: text.includes('正在导入项目'),
        ready: window.__store
          .getState()
          .repos.some((r) => r.path.replaceAll('\\', '/').toLowerCase() === dest)
      }
      const last = samples.at(-1)
      if (!last || Object.keys(state).some((k) => state[k] !== last[k])) {
        samples.push({ ...state, at: Date.now() })
      }
      if (!open || samples.length >= 2000) {
        stop()
      }
    }
    const observer = new MutationObserver(observe)
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-state']
    })
    const tick = () => {
      const now = Date.now()
      maxGap = Math.max(maxGap, now - lastFrame)
      lastFrame = now
      observe()
      if (samples.at(-1).open && samples.length < 2000) {
        handle = requestAnimationFrame(tick)
      }
    }
    let handle = requestAnimationFrame(tick)
    function stop() {
      observer.disconnect()
      cancelAnimationFrame(handle)
    }
    return { samples, stop, gap: () => maxGap }
  }, destination.replaceAll('\\', '/').toLowerCase())
  const captured = new Set()
  const tried = new Set()
  let maxFrameGap
  const phases = await (async () => {
    try {
      await dialog.getByRole('button', { name: /^(克隆|Clone)$/ }).click()
      return await until(
        async () => {
          const samples = await observer.evaluate((o) => o.samples)
          const current = samples.at(-1)
          if (!current) {
            return false
          }
          if (!current.open) {
            return samples
          }
          for (const key of ['percent', 'finishing', 'importing']) {
            if (!current[key] || tried.has(key)) {
              continue
            }
            tried.add(key)
            const ok = await ctx.shot(key)
            if (
              ok &&
              (await observer.evaluate(
                (o, k) => o.samples.at(-1)?.open && o.samples.at(-1)?.[k],
                key
              ))
            ) {
              captured.add(key)
            }
          }
          return false
        },
        120000,
        20
      )
    } finally {
      maxFrameGap = await observer.evaluate((o) => {
        o.stop()
        return o.gap()
      })
      await observer.dispose()
    }
  })()
  const exit = gitExit(c.trace, c.url, start)
  const final = phases.at(-1)
  const registered = await count()
  const head = execFileSync('git', ['-C', destination, 'rev-parse', 'HEAD'], {
    encoding: 'utf8'
  }).trim()
  ctx.check('就绪后关窗', registered === 1 && head === c.head && final.ready && final.at >= exit, {
    registered,
    head,
    exit,
    maxFrameGap,
    phases
  })
  const lastPercent = phases.findLast(
    (s, i) => s.open && s.percent && !phases[i - 1]?.percent && s.at < exit
  )
  const finish = phases.find((s) => s.open && s.finishing && lastPercent && s.at >= lastPercent.at)
  const importing = phases.find((s) => s.open && s.importing)
  const enough =
    lastPercent &&
    maxFrameGap < 250 &&
    exit - lastPercent.at >= 300 &&
    captured.has('percent') &&
    phases.find((s) => s.at > lastPercent.at && (!s.open || !s.percent))?.at >= exit
  if ((finish && lastPercent) || enough) {
    ctx.check(
      'Git 完成提示',
      !!finish && !!lastPercent && finish.at >= lastPercent.at && finish.at < exit,
      { at: finish?.at, exit }
    )
  }
  if (importing || (maxFrameGap < 250 && final.at - exit >= 300)) {
    ctx.check('Git 退出后导入', !!importing && importing.at >= exit && importing.at < final.at, {
      at: importing?.at,
      exit
    })
  }
  await ctx.shot('关窗后')
  requireFixture(
    lastPercent &&
      (finish ? captured.has('finishing') : enough) &&
      (importing ? captured.has('importing') : maxFrameGap < 250 && final.at - exit >= 300),
    '阶段过短或未取得两段提示画面，保留已确认的失败'
  )
}

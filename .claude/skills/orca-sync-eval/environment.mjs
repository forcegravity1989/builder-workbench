import { hostname } from 'node:os'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { requireFixture } from './support.mjs'

const read = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
// Only stable fixture fields may survive a run. Never persist PIDs or permission to grant access.
function reusable(c) {
  const { editor, tree, quick, quickTrigger, url, report, reportPath, content } = c.M096 ?? {}
  const { url: gitUrl, head, folder, open } = c.M026 ?? {}
  return {
    machine: hostname(),
    fixture: c.fixture,
    profile: c.profile,
    M096: { editor, tree, quick, quickTrigger, url, report, reportPath, content },
    M026: { url: gitUrl, head, folder, open }
  }
}
export function configuration(file) {
  const run = read(file)
  if (!run.environment) {
    return run
  }
  const saved = read(path.resolve(path.dirname(file), run.environment))
  requireFixture(saved.machine === hostname(), '请为本机准备专用评测配置')
  const stable = reusable(saved)
  requireFixture(!run.fixture || run.fixture === stable.fixture, '夹具版本变化，请重新登记')
  requireFixture(
    !run.M096 && !Object.keys(run.M026 ?? {}).some((k) => !['parent', 'trace'].includes(k)),
    '不要在本轮改写固化夹具，变更时登记新版本'
  )
  return { ...stable, ...run, M026: { ...stable.M026, ...run.M026 } }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , source, dest] = process.argv
  const config = read(source)
  requireFixture(
    config.fixture && config.profile && !config.environment,
    '请从完整的隔离配置提取稳定字段'
  )
  const stable = reusable(config)
  for (const url of [stable.M096.url, stable.M026.url].filter(Boolean)) {
    const parsed = new URL(url)
    requireFixture(
      !parsed.username && !parsed.password && !parsed.search && !parsed.hash,
      '测试地址不能含凭据、参数或片段'
    )
  }
  writeFileSync(dest, JSON.stringify(stable, null, 2), { flag: 'wx' })
}

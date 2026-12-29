import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { handleStatusNotice } from '../../support/status-notice'
import { offlineProviderEnv, writeOfflineProviders } from '../../support/local-desktop'
import { finishTaskSources, taskSources } from '../../support/task-sources'
import { git, notes, versionTest } from '../../support/version-projects'

const binFor = (repo: string) => join(dirname(repo), 'offline-bin')
const test = versionTest((repo) => {
  git(repo, 'remote', 'add', 'origin', 'https://github.com/monica-fixture/project-A.git')
}).extend({
  workbenchAppExtraArgs: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
  launchEnv: async ({ projects }, provide) => {
    test.skip(process.platform !== 'win32', '只检查 Windows 本机 GitHub 认证恢复')
    const bin = binFor(projects.A)
    writeOfflineProviders(bin)
    writeFileSync(
      join(binFor(projects.A), 'gh-fixture.cjs'),
      `
const fs = require('node:fs')
const command = process.argv.slice(2).join(' ')
const log = __dirname + '/auth.txt'
if (command==='--version') console.log('gh version 2.82.0')
else if (command==='auth login') fs.appendFileSync(log, 'login\\n')
else if (command==='auth status') {
  const ready = fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('login')
  fs.appendFileSync(log, ready ? 'signed-in\\n' : 'signed-out\\n')
  if (ready) console.log('Logged in to github.com account monica-fixture')
  else {
    console.error('You are not logged into any GitHub hosts.')
    process.exitCode=1
  }
} else process.exitCode=1
`
    )
    await provide({
      ...offlineProviderEnv(bin, dirname(bin)),
      GIT_ALLOW_PROTOCOL: 'file',
      GIT_CONFIG_GLOBAL: join(bin, 'gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1'
    })
  }
})

const missing = '在项目 A 打开任务页，切到议题并查看 GitHub 的认证提示'
const recover = '在外部完成离线登录，保持任务页打开等待自动复查'
const refresh = '在原任务页刷新 GitHub 议题'

test(
  'M069-01 · Windows 登录 GitHub 后任务页自动清除认证提示，刷新可读新议题',
  notes(
    'M069',
    { login: [missing, recover, refresh] },
    '打开任务页，留在原页完成外部登录、等待认证恢复并刷新。',
    'Windows 隔离桌面窗口可见，临时 gh 已安装但未登录。列表由离线任务服务提供。',
    '核对本机真实认证探测与刷新后的新请求。未验真实账号、联网读取、WSL 或后台隐藏窗口。'
  ),
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    info.setTimeout(150000)
    await handleStatusNotice(page)
    const id = await page.evaluate(
      async (path) =>
        (await window.api.repos.list()).find((repo) => repo.path.replaceAll('\\', '/') === path)
          ?.id,
      projects.A.replaceAll('\\', '/')
    )
    if (!id) {
      throw new Error('未找到临时项目 A')
    }
    const service = await taskSources(electronApp, { A: id, B: '', nativePreflight: true })
    const proof = await evidence(page, info)
    const bin = binFor(projects.A)
    const calls = () => readFileSync(join(bin, 'auth.txt'), 'utf8').trim().split(/\r?\n/)
    const notice = page
      .getByRole('status')
      .filter({ hasText: /GitHub.*(?:需要提供商认证|provider auth needed)/i })
    const filters = page.locator('[data-contextual-tour-target="tasks-search-presets"]')
    const button = filters.getByRole('button', {
      name: /^(刷新 GitHub 工作|Refresh GitHub work)$/i
    })
    const item = page.getByRole('heading', { name: 'needle GitHub A 1', exact: true })
    const ids = ['M069/login']
    try {
      await proof.check(
        missing,
        'GitHub 显示需要认证，本机工具实际返回未登录。',
        notice,
        async () => {
          await page.locator('[data-contextual-tour-target="sidebar-tasks"]').click()
          await filters.getByRole('button', { name: /^(议题|Issues)$/ }).click()
          await expect(filters.locator('[data-github-items-search-input]')).toHaveValue(
            /\bis:issue\b/
          )
          await expect(notice).toBeVisible({ timeout: 30000 })
          expect(calls()).toContain('signed-out')
          expect(await page.evaluate(() => document.visibilityState)).toBe('visible')
          return await notice.innerText()
        },
        ids
      )
      await proof.check(
        recover,
        '不点刷新，任务页重新执行登录检查，提示消失并恢复刷新按钮。',
        button,
        async () => {
          execFileSync(join(bin, 'gh.exe'), ['auth', 'login'], { windowsHide: true })
          await expect
            .poll(
              () => {
                const events = calls()
                return events.slice(events.indexOf('login') + 1)
              },
              { timeout: 65000 }
            )
            .toContain('signed-in')
          expect(calls()).toContain('login')
          await expect(notice).toHaveCount(0)
          await expect(button).toBeEnabled()
          return '离线登录后 gh 收到新的认证检查，认证提示消失，原页刷新按钮可用。'
        },
        ids
      )
      await proof.check(
        refresh,
        '任务页重新查询项目 A，显示本轮新标题，不再提示需要认证。',
        item,
        async () => {
          await service.evaluate((s) => {
            s.revision = 1
          })
          await button.click()
          await expect(item).toBeVisible({ timeout: 30000 })
          await expect(notice).toHaveCount(0)
          const count = (await service.jsonValue()).github.filter(
            (r) => r.revision === 1 && /\bis:issue\b/.test(r.query)
          ).length
          expect(count).toBeGreaterThan(0)
          return `项目 A 新增 ${count} 次列表读取，显示 ${await item.innerText()}。`
        },
        ids
      )
    } finally {
      await proof.close()
      await finishTaskSources(service, info)
    }
  }
)

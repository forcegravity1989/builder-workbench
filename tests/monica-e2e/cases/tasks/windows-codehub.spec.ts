import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { handleStatusNotice } from '../../support/status-notice'
import { git, notes, versionTest } from '../../support/version-projects'

const binFor = (repo: string) => path.join(path.dirname(repo), 'npm test bin')
const logs = (repo: string) => path.join(binFor(repo), 'calls.txt')
function calls(repo: string) {
  return existsSync(logs(repo)) ? readFileSync(logs(repo), 'utf8').trim().split(/\r?\n/) : []
}

const test = versionTest((repo) => {
  git(repo, 'remote', 'add', 'origin', 'https://codehub.example.invalid/fixture/project-A.git')
}).extend({
  workbenchAppExtraArgs: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
  launchEnv: async ({ projects }, provide) => {
    test.skip(process.platform !== 'win32', '只检查 Windows 命令脚本的发现和执行')
    const bin = binFor(projects.A)
    mkdirSync(bin)
    // External provider responses only. Both preflight and task IPC must locate and execute
    // the real .cmd through their own Windows command resolution, including the space in PATH.
    // Reserve the command name so even the missing-tool check cannot resolve a personal CLI.
    writeFileSync(
      path.join(bin, 'codehub-cli.cmd'),
      '@echo off\r\n1>&2 echo codehub-cli is not installed or not on PATH\r\nexit /b 1\r\n'
    )
    writeFileSync(
      path.join(bin, 'provider.cjs'),
      `
const fs=require('node:fs')
const path=require('node:path')
const args=process.argv.slice(2)
function reply(event,value){
  fs.appendFileSync(path.join(__dirname,'calls.txt'),event+'\\n')
  console.log(value)
  process.exitCode=0
}
if(args[0]==='--version') reply('version','1.3.4')
else if(args[0]==='auth' && args[1]==='status') reply('status','LOGIN yes')
else if(args[0]==='issue' && args[1]==='list' &&
   args[args.indexOf('-p')+1]==='fixture/project-A' && args[args.indexOf('-H')+1]==='codehub.example.invalid'){
   reply('issues',JSON.stringify([{iid:31,title:'Windows CMD fixture 31',state:'opened',web_url:'https://codehub.example.invalid/fixture/project-A/issues/31',updated_at:'2026-09-24T00:00:00Z'}]))
}else if(args[1]==='list') reply('other','[]')
else process.exitCode=1
`
    )
    const key = Object.keys(process.env).find((name) => name.toLowerCase() === 'path') ?? 'Path'
    const other = (process.env[key] ?? '')
      .split(';')
      .filter(
        (dir) =>
          path.isAbsolute(dir) &&
          !['', '.exe', '.cmd', '.com', '.bat', '.ps1'].some((ext) =>
            existsSync(path.join(dir, `codehub-cli${ext}`))
          )
      )
    const proxy = 'http://127.0.0.1:1'
    await provide({
      [key]: [bin, ...other].join(';'),
      MONICA_FIXTURE_NODE: process.execPath,
      GIT_ALLOW_PROTOCOL: 'file',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: path.join(bin, 'gitconfig'),
      GH_CONFIG_DIR: path.join(bin, 'gh'),
      GH_TOKEN: '',
      GITHUB_TOKEN: '',
      HTTP_PROXY: proxy,
      HTTPS_PROXY: proxy
    })
  }
})

const missing = '打开项目 A 的任务页，查看命令返回未安装错误时的提示'
const retry = '换入可用的命令脚本，留在 CodeHub 任务页刷新'
const setup =
  '隔离目录里的命令先返回未安装错误，再换为能列出测试议题的 .cmd。目录名含空格，不访问真实账号或服务。'
test(
  'M019-01 · Windows 换入可用的 CodeHub 命令脚本后，任务页刷新能看到议题，集成页也能识别',
  notes(
    'M019',
    { windows: '打开集成设置并重新检查 CodeHub' },
    '任务页给出缺失工具提示，换入可用脚本，刷新后显示第 31 号议题。再到集成页重新检查。',
    setup,
    '只验 Windows 命令脚本报错后的提示、刷新恢复和集成检测。未验系统找不到可执行文件、npm 安装、双机切换或真实登录。',
    false,
    { M069: { cmd: retry, 'missing/codehub': [missing, retry] } }
  ),
  async ({ workbenchPage: page, projects }, info) => {
    await handleStatusNotice(page)
    const proof = await evidence(page, info)
    const card = page.locator('#integrations-codehub')
    const filters = page.locator('[data-contextual-tour-target="tasks-search-presets"]')
    const refresh = filters.getByRole('button', { name: /^(刷新 CodeHub|Refresh CodeHub)$/ })
    const alert = page.getByText(
      /^project-A — CodeHub (?:找不到 codehub-cli|Cannot find codehub-cli)/i
    )
    const item = page.getByRole('heading', { name: 'Windows CMD fixture 31', exact: true })
    try {
      await proof.check(
        missing,
        '项目 A 的 CodeHub 提示找不到工具，建议检查安装和 PATH。',
        alert,
        async () => {
          await page.locator('[data-contextual-tour-target="sidebar-tasks"]').click()
          await expect(refresh).toBeVisible()
          await expect(alert).toBeVisible({ timeout: 30000 })
          await expect(alert).toContainText('PATH')
          await expect(item).toHaveCount(0)
          return await alert.innerText()
        },
        ['M069/missing/codehub']
      )
      await proof.check(
        retry,
        '无需重启，缺失提示消失，项目 A 显示第 31 号议题。',
        item,
        async () => {
          const bin = binFor(projects.A)
          writeFileSync(
            path.join(bin, 'codehub-cli.cmd'),
            '@echo off\r\n"%MONICA_FIXTURE_NODE%" "%~dp0provider.cjs" %*\r\n'
          )

          const count = calls(projects.A).length
          await refresh.click()
          await expect(item).toBeVisible({ timeout: 30000 })
          await expect(alert).toHaveCount(0)
          expect(calls(projects.A).slice(count)).toContain('issues')
          return `命令脚本收到项目 A 的议题请求，错误已清除，列表显示 ${await item.innerText()}`
        },
        ['M069/cmd', 'M069/missing/codehub']
      )
      await proof.check(
        '打开集成设置并重新检查 CodeHub',
        '卡片显示已连接，重新检查再次执行同一脚本的版本和登录探测。',
        card,
        async () => {
          await page.evaluate(() => {
            const state = window.__store!.getState()
            state.openSettingsTarget({ pane: 'integrations', repoId: null })
            state.openSettingsPage()
          })
          const connected = card.getByText(/^(已连接|Connected)$/i)
          await expect(card).toBeVisible()
          const expand = card
            .locator('button[aria-expanded="false"]')
            .filter({ hasText: 'CodeHub' })
          if (await expand.isVisible()) {
            await expand.click()
          }
          const recheck = card.getByRole('button', { name: /^(重新检查|Re-check)$/i })
          await expect(recheck).toBeVisible()
          const count = calls(projects.A).length
          await recheck.click()
          await expect
            .poll(() => calls(projects.A).slice(count), { timeout: 30000 })
            .toEqual(expect.arrayContaining(['version', 'status']))
          await expect(connected).toBeVisible()
          return `脚本收到版本和登录检查，CodeHub 卡片显示${await connected.innerText()}`
        },
        ['M019/windows']
      )
    } finally {
      await proof.close()
    }
  }
)

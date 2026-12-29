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
    writeFileSync(
      path.join(bin, 'codehub-cli.cmd'),
      '@echo off\r\n"%MONICA_FIXTURE_NODE%" "%~dp0provider.cjs" %*\r\n'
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

const setup =
  'Windows 隔离项目的启动 PATH 只给 CodeHub 提供带空格目录中的 codehub-cli.cmd。脚本返回固定外部数据，不接入账号和真实服务。'
test(
  'M019-01 · Windows 仅有 CodeHub 命令脚本，集成页能识别，任务页能读取项目议题',
  notes(
    'M019',
    { windows: '打开集成设置并重新检查 CodeHub' },
    '在集成设置重新检查 CodeHub，再查看项目 A 的第 31 号议题。',
    setup,
    '只验 Windows 命令脚本检测和读取。不安装 npm 包，不验双机切换或真实登录。',
    false,
    { M069: { cmd: '打开全部任务查看当前项目的议题' } }
  ),
  async ({ workbenchPage: page, projects }, info) => {
    await handleStatusNotice(page)
    const proof = await evidence(page, info)
    const card = page.locator('#integrations-codehub')
    try {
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
          await expect(connected).toBeVisible({ timeout: 30000 })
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
      await page.keyboard.press('Escape')
      await expect(card).toBeHidden()
      const item = page.getByRole('heading', { name: 'Windows CMD fixture 31', exact: true })
      await proof.check(
        '打开全部任务查看当前项目的议题',
        '项目 A 的 CodeHub 列表显示命令脚本返回的第 31 号议题。',
        item,
        async () => {
          await page.locator('[data-contextual-tour-target="sidebar-tasks"]').click()
          await expect(
            page
              .locator('[data-contextual-tour-target="tasks-search-presets"]')
              .getByRole('combobox', { name: /^(项目|Projects)$/ })
          ).toContainText('project-A')
          await expect(item).toBeVisible({ timeout: 30000 })
          expect(calls(projects.A)).toContain('issues')
          return `命令脚本收到指定主机和项目的 issue list，列表显示 ${await item.innerText()}`
        },
        ['M069/cmd']
      )
    } finally {
      await proof.close()
    }
  }
)

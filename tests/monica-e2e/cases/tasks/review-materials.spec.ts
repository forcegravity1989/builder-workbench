import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { runDirectionJourney } from '../../../e2e/app-fixtures/workbench-direction'
import { observedStep } from '../../support/observed-step'
import { prepareRailPages } from '../../support/rail-visibility'
import { taskTest } from '../../support/task-sources'
import { git, notes } from '../../support/version-projects'

const personal = 'https://github.com/monica-fixture/project-A.git'
const team = 'https://github.com/monica-team/project-A.git'
const test = taskTest().extend({
  launchEnv: async ({ launchEnv, projects }, provide) => {
    test.skip(process.platform !== 'win32', '使用 Windows 隔离命令启动器')
    expect(launchEnv.GIT_ALLOW_PROTOCOL).toBe('file')
    const root = dirname(projects.A)
    const bin = join(root, 'offline-bin')
    const exe = execFileSync('where.exe', ['git.exe'], { encoding: 'utf8', windowsHide: true })
      .trim()
      .split(/\r?\n/)[0]
    // Keep remote discovery intact. Rewrite only transport calls, with network protocols disabled.
    const rewrite = [personal, team].flatMap((url, i) => [
      '-c',
      `url.${pathToFileURL(join(root, i ? 'team.git' : 'personal.git')).href}.insteadOf=${url}`
    ])
    copyFileSync(join(bin, 'fixture-launcher.exe'), join(bin, 'git.exe'))
    writeFileSync(
      join(bin, 'git-fixture.cjs'),
      `
      const args = process.argv.slice(2)
      if (args.some(arg => ['fetch','push','pull','ls-remote'].includes(arg))) args.unshift(...${JSON.stringify(rewrite)})
      process.exit(require('node:child_process').spawnSync(${JSON.stringify(exe)},args,{
        stdio:'inherit', windowsHide:true, env:{...process.env,GIT_ALLOW_PROTOCOL:'file'}
      }).status ?? 1)
    `
    )
    // A second POST for the same open head must lead to a lookup, not another successful PR.
    writeFileSync(
      join(bin, 'gh-fixture.cjs'),
      `
      const args = process.argv.slice(2)
      const fs = require('node:fs')
      const log = ${JSON.stringify(join(root, 'requests.jsonl'))}
      const open = fs.existsSync(log)
      const api = args.find(a => /^repos\\/monica-team\\/project-A\\/pulls$/i.test(a))
      const pr = { number:7, html_url:'https://github.com/monica-team/project-A/pull/7', state:'open' }
      function oid() {
        return require('node:child_process').execFileSync(${JSON.stringify(exe)},
          ['-C',${JSON.stringify(join(root, 'personal.git'))},'rev-parse','refs/heads/bw/project'],
          {encoding:'utf8',windowsHide:true}).trim()
      }
      if (args.includes('--version')) console.log('gh version 2.50.0')
      else if (args[0]==='api' && args.includes('user')) console.log('{"login":"monica-fixture"}')
      else if (args[0]==='api' && api && args.includes('POST')) {
        const body = JSON.parse(fs.readFileSync(0,'utf8'))
        fs.appendFileSync(log,JSON.stringify({api,body,oid:oid()})+'\\n')
        if (open) { console.error('A pull request already exists'); process.exit(1) }
        console.log(JSON.stringify(pr))
      } else if (args[0]==='api' && api && args.includes('GET') &&
                 args.includes('head=monica-fixture:bw/project') && args.includes('base=main')) {
        const match = open && {...pr,base:{ref:'main'},
          head:{ref:'bw/project',sha:oid(),repo:{full_name:'monica-fixture/project-A'}}}
        if (match && args.includes('state=open') && fs.readFileSync(log,'utf8').trim().split('\\n').length === 2) {
          fs.writeFileSync(log+'.lookup', JSON.stringify({api,number:match.number,oid:match.head.sha}))
        }
        console.log(JSON.stringify([match ? [match] : []]))
      } else process.exit(1)
    `
    )
    await provide(launchEnv)
  },
  seededRepoPath: async ({ seededRepoPath: repo }, provide) => {
    git(repo, 'config', 'user.name', 'Monica Fixture')
    git(repo, 'config', 'user.email', 'fixture@example.invalid')
    mkdirSync(join(repo, '.bw'), { recursive: true })
    writeFileSync(
      join(repo, '.bw/project.toml'),
      'name = "运营看板"\nnorth_star = "让运营数据成为每天行动的依据"\n'
    )
    writeFileSync(join(repo, '.bw/.gitignore'), 'worktrees/\n')
    git(repo, 'add', '-f', '.bw/project.toml', '.bw/.gitignore')
    git(repo, 'commit', '-m', 'Seed project card')
    git(repo, 'remote', 'add', 'upstream', team)
    for (const [role, bare] of [
      ['origin', 'personal.git'],
      ['upstream', 'team.git']
    ]) {
      git(repo, 'clone', '--bare', '--no-hardlinks', repo, join(dirname(repo), bare))
      git(repo, 'update-ref', `refs/remotes/${role}/main`, 'HEAD')
      git(repo, 'symbolic-ref', `refs/remotes/${role}/HEAD`, `refs/remotes/${role}/main`)
    }
    await provide(repo)
  }
})

const card = '修改名片愿景并确认向团队仓提评审'
const milestone = '增加里程碑与特性，确认更新同一评审'
test(
  'M079-04 · 名片和里程碑依次推到个人仓，评审交给团队仓',
  notes(
    'M079',
    { 'route/card': card, 'route/milestone': milestone },
    '先提交新愿景，再提交里程碑。两次确认方向与两端实际提交应一致。',
    'Windows 临时个人仓 origin 与团队仓 upstream，共用初始 main。仅允许本地 Git 传输。',
    '复用项目材料工作树与同一评审。核对真实推送与隔离 gh 请求，未连接真实 GitHub。'
  ),
  async ({ workbenchPage: page, seededRepoPath: repo }, info) => {
    info.setTimeout(480_000)
    const root = dirname(repo)
    const fork = join(root, 'personal.git')
    const start = git(repo, 'rev-parse', 'main')
    const vision = '让运营每天看清变化，及时安排跟进'
    let previous = start
    let shot: Buffer | undefined
    await prepareRailPages(page)
    const repoId = await page.evaluate(() => window.__store!.getState().activeRepoId)
    if (!repoId) {
      throw new Error('没有活动测试项目')
    }
    await runDirectionJourney(page, repoId, {
      submit: true,
      vision,
      observer: {
        async point(target) {
          if ((await target.textContent())?.trim() !== '确认提交') {
            return
          }
          await expect(target).toBeEnabled()
          const summary = page.locator('.wb-ml-review:visible')
          const routes = summary.locator('[aria-label="提交方向"] > span[title]')
          await expect(routes).toHaveCount(2)
          await expect(routes.first()).toHaveAttribute(
            'title',
            /^github\.com\/monica-fixture\/project-A · bw\/project$/i
          )
          await expect(routes.last()).toHaveAttribute(
            'title',
            /^github\.com\/monica-team\/project-A · main$/i
          )
          shot = await summary.screenshot()
        },
        async result(name) {
          if (name !== 'charter-saved' && name !== 'review-submitted') {
            return
          }
          if (!shot) {
            throw new Error('缺少提交方向确认页')
          }
          const first = name === 'charter-saved'
          const oid = git(fork, 'rev-parse', 'refs/heads/bw/project')
          expect(git(repo, 'rev-parse', 'refs/heads/bw/project')).toBe(oid)
          expect(git(repo, 'rev-parse', 'main')).toBe(start)
          expect(git(fork, 'rev-parse', 'main')).toBe(start)
          expect(git(join(root, 'team.git'), 'show-ref', '--heads')).toBe(
            `${start} refs/heads/main`
          )
          const changed = git(fork, 'diff', '--name-only', previous, oid)
          expect(changed).toBe(first ? '.bw/project.toml' : '.bw/milestones.json')
          expect(git(fork, 'show', `${oid}:.bw/project.toml`)).toContain(vision)
          if (!first) {
            expect(git(fork, 'rev-parse', `${oid}^`)).toBe(previous)
            const content = git(fork, 'show', `${oid}:.bw/milestones.json`)
            expect(content).toContain('首版运营看板上线')
            expect(content).toContain('运营数据汇总')
          }
          const calls = readFileSync(join(root, 'requests.jsonl'), 'utf8').trim().split('\n')
          expect(calls).toHaveLength(first ? 1 : 2)
          const request = JSON.parse(calls.at(-1)!)
          expect(request).toMatchObject({
            api: expect.stringMatching(/^repos\/monica-team\/project-A\/pulls$/i),
            body: {
              head: 'monica-fixture:bw/project',
              head_repo: expect.stringMatching(/^project-A$/i),
              base: 'main'
            },
            oid
          })
          if (!first) {
            const lookup = readFileSync(join(root, 'requests.jsonl.lookup'), 'utf8')
            expect(JSON.parse(lookup)).toEqual({ api: request.api, number: 7, oid })
          }
          await observedStep(
            info,
            first ? card : milestone,
            first
              ? '仅个人仓材料分支新增名片变更，团队仓收到以 main 为目标的评审请求。'
              : '按来源与目标分支查回评审 #7，提交已更新至里程碑，名片保留，团队仓分支不变。',
            `${request.body.head} @ ${oid}，仅改 ${changed}。隔离 gh 收到 ${request.api} → main，团队仓仅有 main @ ${start}。`,
            [first ? 'M079/route/card' : 'M079/route/milestone'],
            shot
          )
          previous = oid
          shot = undefined
        }
      }
    })
  }
)

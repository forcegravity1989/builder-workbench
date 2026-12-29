import { readFile, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { prepareRailPages } from '../../support/rail-visibility'
import { taskTest } from '../../support/task-sources'
import { git, notes } from '../../support/version-projects'

const test = taskTest().extend({
  launchEnv: async ({ launchEnv }, provide) =>
    provide({ ...launchEnv, GIT_ALLOW_PROTOCOL: 'file:http' })
})

// Monica ignores filesystem paths when identifying review remotes. Serve only the two
// disposable repositories' dumb HTTP metadata and loose objects, as in the project wall fixture.
async function remotes(repo: string) {
  const root = path.dirname(repo)
  const heads = new Map<string, string>()
  for (const role of ['team', 'personal']) {
    const dir = path.join(root, role)
    git(repo, 'clone', '--local', '--no-hardlinks', repo, dir)
    writeFileSync(path.join(dir, 'source.txt'), role)
    git(dir, 'add', 'source.txt')
    git(dir, 'commit', '-m', role)
    git(dir, 'update-server-info')
    heads.set(role, git(dir, 'rev-parse', 'HEAD'))
  }
  const server = createServer((req, res) => {
    const match =
      /^\/(team|personal)\.git\/(HEAD|info\/refs|objects\/info\/packs|objects\/[a-f0-9]{2}\/[a-f0-9]{38,62})$/.exec(
        (req.url ?? '').split('?')[0]
      )
    if (!match) {
      res.writeHead(404).end()
      return
    }
    readFile(path.join(root, match[1], '.git', match[2]), (err, data) => {
      if (err) {
        res.writeHead(404).end()
        return
      }
      res.end(data)
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    server.close()
    throw new Error('本机 Git 测试仓未启动')
  }
  return {
    server,
    url: `http://127.0.0.1:${address.port}`,
    team: heads.get('team')!,
    personal: heads.get('personal')!
  }
}

const update = '在项目总览点更新代码'
test(
  'M079-01 · 个人仓与团队仓各领先一个不同提交，主检出从团队仓更新',
  notes(
    'M079',
    { 'update/normal': update },
    '本机已选团队主仓和个人推送仓。两仓在同一文件写入不同内容。',
    '两个临时 Git 仓仅以本机 HTTP 提供读取。项目预设主仓 team，个人仓 origin。',
    '只检查普通主检出的更新，不验设置过程、推送、提评审和材料工作树。'
  ),
  async ({ workbenchPage: page, projects }, info) => {
    const repo = projects.A
    const proof = await evidence(page, info)
    const { server, url, team, personal } = await remotes(repo)
    try {
      const start = git(repo, 'rev-parse', 'HEAD')
      expect(team).not.toEqual(personal)
      git(repo, 'remote', 'set-url', 'origin', `${url}/personal.git`)
      git(repo, 'remote', 'add', 'team', `${url}/team.git`)
      git(
        repo,
        'config',
        '--local',
        'monica.reviewRemotes',
        JSON.stringify(['team', 'origin', '127.0.0.1/team', '127.0.0.1/personal'])
      )
      git(repo, 'update-ref', 'refs/remotes/team/main', start)
      git(repo, 'symbolic-ref', 'refs/remotes/team/HEAD', 'refs/remotes/team/main')
      await prepareRailPages(page)
      await page.getByRole('button', { name: '项目总览', exact: true }).click()
      const button = page.getByRole('button', { name: '更新代码', exact: true })
      const message = page.getByText(`已更新到 team/main @ ${team.slice(0, 12)}（拉入 1 个提交）`, {
        exact: true
      })
      await proof.check(
        update,
        '提示更新至 team/main，Git 主检出与团队提交一致，磁盘文件为团队内容。',
        message,
        async () => {
          await expect(button).toBeEnabled()
          expect(git(repo, 'rev-parse', 'HEAD')).toBe(start)
          await button.click()
          await expect(message).toBeVisible({ timeout: 30000 })
          expect(git(repo, 'rev-parse', 'HEAD')).toBe(team)
          expect(git(repo, 'rev-parse', 'refs/remotes/team/main')).toBe(team)
          expect(readFileSync(path.join(repo, 'source.txt'), 'utf8')).toBe('team')
          return `主检出 ${team.slice(0, 12)}，个人仓 ${personal.slice(0, 12)}，文件内容 team。`
        },
        ['M079/update/normal']
      )
    } finally {
      server.close()
      await proof.close()
    }
  }
)

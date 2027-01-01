import type { readCodeHubBranchReview } from '../../../../src/main/codehub/mr-branch-review'
import { createRequire } from 'node:module'
import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { ruleCase } from '../../support/rule'

// Keep the real charter submission and MR readers. Only the provider and unused
// Git/GitHub paths are replaced, so an accidental write fails even when caught.
async function fixture() {
  const outfile = test.info().outputPath('charter-codehub.cjs')
  await build({
    stdin: {
      contents: `
      export { createCharterReview as submit } from './src/main/workbench/charter-create-review'
      export { readCodeHubBranchReview as read } from './src/main/codehub/mr-branch-review'
      export { install } from './src/main/codehub/cli'
    `,
      resolveDir: process.cwd()
    },
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    bundle: true,
    outfile,
    plugins: [
      {
        name: 'offline-charter-review',
        setup(b) {
          b.onLoad({ filter: /[\\/]codehub[\\/]cli\.ts$/ }, () => ({
            contents: `
          let command
          export function install(handler) { command = handler }
          export function runCodeHubCli(args) { return command(args) }
        `
          }))
          b.onLoad({ filter: /[\\/](?:create-github-pull-request|trunk-baseline)\.ts$/ }, () => ({
            contents: `
          export function createGitHubPullRequest(){throw Error('Unexpected GitHub call')}
          export function runTrunkBaseline(){throw Error('Missing test base')}
        `
          }))
          b.onLoad({ filter: /[\\/]charter-remote-probe\.ts$/ }, () => ({
            contents: `
          export const execMessage = e => e.message
          export const oneLine = String
        `
          }))
        }
      }
    ]
  })
  const api: {
    install(fn: (args: string[]) => string): void
    submit(input: {
      reviewRemotes: { target: string; publish: string; targetUrl: string; pushUrl: string }
      identity: { remoteUrl: string }
      baseBranch: string
      firstTime: boolean
      execOptions: Record<string, never>
      executionHostId: 'local'
      treePath: string
      filled: string[]
    }): Promise<unknown>
    read: typeof readCodeHubBranchReview
  } = createRequire(outfile)(outfile)
  return api
}

test(
  ...ruleCase(
    {
      id: 'M079-06',
      title: 'CodeHub 同名分支有两份评审，只关联来自个人仓的那份',
      scene: '团队仓已有另一位同事的同名分支评审，随后出现我的评审。',
      precondition: '在本地提供两份离线评审详情，列表省略来源地址，必须读详情辨认两端。',
      action: '先仅提供同事的评审，再加入本人的评审，尝试关联并重新查询',
      expected: '第一次拒绝错认同事的评审。第二次关联我的原编号，重查仍是它，全程没有新建。',
      conditions: ['route/existing'],
      scope: '调用名片提交与分支评审查询，替代 CodeHub 命令行。未打开真实详情窗口或访问企业仓库。'
    },
    async () => {
      const api = await fixture()
      const host = 'codehub-g.huawei.com'
      const remote = { host, project: 'Team/project' },
        sourceRemote = { host, project: 'Mine/project' }
      const targetUrl = `https://${host}/${remote.project}`
      const pushUrl = `https://${host}/${sourceRemote.project}`
      const ref = { sourceBranch: 'bw/project', targetBranch: 'main' }
      const url = (iid: number) => `${targetUrl}/merge_requests/${iid}`
      const numbers = [31]
      const seen: number[] = [],
        calls: string[] = []
      api.install((args) => {
        calls.push(args.slice(0, 2).join(' '))
        const field = (k: string) => args[args.indexOf(k) + 1]
        expect(field('-H')).toBe(host)
        expect(field('-p')).toBe(remote.project)
        const row = (iid: number) => ({
          iid,
          state: 'opened',
          source_branch: ref.sourceBranch,
          target_branch: ref.targetBranch,
          web_url: url(iid)
        })
        if (args[0] === 'mr' && args[1] === 'list') {
          expect(field('--source-branch')).toBe(ref.sourceBranch)
          expect(field('--target-branch')).toBe(ref.targetBranch)
          return JSON.stringify(
            numbers.map((id) => ({ ...row(id), source_project: {}, target_project: {} }))
          )
        }
        expect(args.slice(0, 2)).toEqual(['mr', 'view'])
        const iid = Number(args[2])
        expect(numbers).toContain(iid)
        seen.push(iid)
        return JSON.stringify({
          ...row(iid),
          source_project: { web_url: iid === 31 ? `https://${host}/Other/project` : pushUrl },
          target_project: { web_url: targetUrl }
        })
      })
      const submit = () =>
        api.submit({
          reviewRemotes: { target: 'upstream', publish: 'origin', targetUrl, pushUrl },
          identity: { remoteUrl: pushUrl },
          baseBranch: 'main',
          firstTime: false,
          execOptions: {},
          executionHostId: 'local',
          treePath: test.info().outputDir,
          filled: []
        })
      expect(await submit()).toMatchObject({
        mode: 'failed',
        stage: 'pr',
        error: expect.stringContaining('重试关联')
      })
      expect(seen).toEqual([31])
      numbers.push(32)
      expect(await submit()).toMatchObject({
        mode: 'pr',
        pr: { number: 32, provider: 'codehub', adopted: true, url: url(32) }
      })
      expect(await api.read({ ...ref, remote, sourceRemote, states: ['opened'] })).toMatchObject({
        state: 'open',
        number: 32,
        url: url(32)
      })
      expect(seen).toEqual([31, 31, 32, 31, 32])
      expect(calls.filter((c) => c !== 'mr list' && c !== 'mr view')).toEqual([])
      return '同事的 #31 未关联。加入我的 #32 后提交和重查均得到 #32，命令记录只有列表和详情读取。'
    }
  )
)

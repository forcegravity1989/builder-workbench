import { createRequire } from 'node:module'
import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { z } from 'zod'
import { ruleCase } from '../../support/rule'
import type * as Host from './team-turn-host'

async function loadHost() {
  const outfile = test.info().outputPath('team-turn.cjs')
  await build({
    entryPoints: ['tests/monica-e2e/cases/scripts/team-turn-host.ts'],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    packages: 'external',
    outfile
  })
  const api: typeof Host = createRequire(outfile)(outfile)
  return api.turnHost()
}

const names = (result: unknown) =>
  z
    .object({ bots: z.array(z.object({ name: z.string() })) })
    .parse(result)
    .bots.map((bot) => bot.name)

test(
  ...ruleCase(
    {
      id: 'M527852586876898678815984845751-08',
      title: '群内助手替同事转派时只见团队助手，主人下一轮仍能找到个人助手',
      scene: '起草和校对是团队助手，私人笔记仅供主人使用。起草有一项正在进行的工作。',
      precondition: '模拟群成员会话日志和已登记的请求，调用本机名单、事项和转派处理器。',
      action:
        '依次查同事请求、混合指令及再次受托的名单，再尝试向私人笔记发问题、新建和改派事项，最后查主人名单',
      expected:
        '前三轮均只见起草和校对。三种转派均明确拒绝个人目标。主人下一轮及普通本机查询均列三名助手。',
      conditions: ['delegate/list', 'delegate/item'],
      scope:
        '验证每轮名单和写入前的目标检查。再次受托使用已存标记。群成员只查路由前的拒绝，主人只查名单。未验标记生成、实际群投递、事项落盘、模型或命令行进程。'
    },
    async () => {
      const host = await loadHost()
      try {
        const team = ['起草', '校对']
        const all = [...team, '私人笔记']
        for (const source of ['peer', 'mixed', 'next'] as const) {
          expect(names(await host.roster(source)), source).toEqual(team)
        }
        await expect(host.send()).rejects.toMatchObject({
          code: 'bot_not_found',
          message: expect.stringContaining('校对')
        })
        const refused = { code: 'invalid_argument', message: expect.stringContaining('校对') }
        await expect(host.add()).rejects.toMatchObject(refused)
        await expect(host.reassign()).rejects.toMatchObject(refused)
        const owner = names(await host.roster('owner'))
        expect(owner).toEqual(all)
        expect(names(await host.local())).toEqual(all)
        return `同事、混合和再次受托三轮均只列两名团队助手。发问、新建和改派各被拒一次。主人两处均见${owner.join(
          '、'
        )}。`
      } finally {
        host.close()
      }
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M527852586876898678815984845751-09',
      title: '只受邀使用校对时，另一名团队助手不出现在名单中',
      scene: '主机公开起草和校对，访客只获校对的单独邀请。',
      precondition: '在同一份三人名单上切换到只邀请一个助手的访问范围。',
      action: '先确认起草和校对都可供团队使用，再按校对的邀请查询助手名单',
      expected: '只返回校对，不包含起草或私人笔记。',
      conditions: ['card/invite'],
      scope: '调用名单处理器，使用已核准的邀请范围。未验邀请签发、接受、界面或聊天访问。'
    },
    async () => {
      const host = await loadHost()
      try {
        expect(names(await host.roster('peer'))).toEqual(['起草', '校对'])
        const invited = names(await host.invited())
        expect(invited).toEqual(['校对'])
        return `团队名单有两人，按单独邀请只返回${invited.join('、')}。`
      } finally {
        host.close()
      }
    }
  )
)

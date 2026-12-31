import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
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

async function localList() {
  const bundled = test.info().outputPath('team-turn.cjs')
  const env = { ...process.env }
  delete env.ORCA_AGENT_SESSION_ID
  delete env.ORCA_TERMINAL_HANDLE
  const { stdout } = await promisify(execFile)(
    process.execPath,
    // CLI imports leave a MessagePort open. End only this child after cleanup and stdout drain.
    [
      '-e',
      'const h=require(process.argv[1]).turnHost();h.local().finally(h.close).then(()=>process.stdout.write("",()=>process.exit(process.exitCode ?? 0)))',
      bundled
    ],
    { windowsHide: true, timeout: 30000, env }
  )
  return names(JSON.parse(stdout).result)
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
      title: '群内助手替同事转派时只见团队助手，主人下一轮仍能联系个人助手',
      scene: '起草和校对是团队助手，私人笔记仅供主人使用。起草有一项正在进行的工作。',
      precondition: '模拟群成员会话日志和已登记的请求，调用本机名单、事项和转派处理器。',
      action:
        '依次查同事请求、混合指令及再次受托的名单，混合轮向群内私人和校对发问，再次受托时向私人发问、新建和改派事项。主人下一轮再向私人发问并核对普通命令行名单',
      expected:
        '前三轮均只见起草和校对。混合轮只有校对收到，且保留团队委托标记。再次受托仍拒绝私人目标。主人下一轮私人收到，普通本机名单仍有三人。',
      conditions: ['delegate/list', 'delegate/item', 'delegate/group', 'delegate/owner'],
      scope:
        '群成员收件、请求和委托标记由原生数据库读回，唤醒用回调记录。再次受托使用预置记录。独立进程执行 bot list 的 JSON 处理器，使用内存调用。未验事项成功写入、模型、真实终端和双机。'
    },
    async () => {
      const host = await loadHost()
      try {
        const team = ['起草', '校对']
        const all = [...team, '私人笔记']
        const [writer, review, personal] = host.members
        expect(names(await host.roster('peer'))).toEqual(team)
        await test.step('主人指令和同事委托同轮出现时，群内只有校对接到起草的请求', async () => {
          expect(names(await host.roster('mixed'))).toEqual(team)
          await expect(host.send()).rejects.toMatchObject({ code: 'bot_not_found' })
          await host.send('bot:校对')
          expect(host.messages(1)).toMatchObject([
            {
              fromBotId: writer.botId,
              toBotId: review.botId,
              teamDelegated: true,
              group: {
                id: 'room',
                rootRequestId: 'root-mixed',
                sourceSessionId: writer.sessionId,
                targetSessionId: review.sessionId
              }
            }
          ])
          expect(host.messages(2)).toEqual([])
          expect(host.requests()).toEqual([{ to_bot_id: review.botId }])
          expect(host.wakes).toEqual([`orca_session_id:${review.sessionId}`])
        })
        expect(names(await host.roster('next'))).toEqual(team)
        await expect(host.send()).rejects.toMatchObject({
          code: 'bot_not_found',
          message: expect.stringContaining('校对')
        })
        const refused = { code: 'invalid_argument', message: expect.stringContaining('校对') }
        await expect(host.add()).rejects.toMatchObject(refused)
        await expect(host.reassign()).rejects.toMatchObject(refused)
        const owner = names(await host.roster('owner'))
        expect(owner).toEqual(all)
        await test.step('主人新一轮在原群联系私人笔记，另以本机命令行处理器读取名单', async () => {
          expect(host.messages(2)).toEqual([])
          await host.send()
          expect(host.messages(2)).toMatchObject([
            {
              fromBotId: writer.botId,
              toBotId: personal.botId,
              group: {
                id: 'room',
                rootRequestId: 'root-owner',
                sourceSessionId: writer.sessionId,
                targetSessionId: personal.sessionId
              }
            }
          ])
          expect(host.messages(2)[0].teamDelegated).not.toBe(true)
          expect(host.requests()).toEqual([
            { to_bot_id: personal.botId },
            { to_bot_id: review.botId }
          ])
          expect(host.wakes).toEqual(
            [review, personal].map((m) => `orca_session_id:${m.sessionId}`)
          )
          expect(await localList()).toEqual(all)
        })
        return `同事、混合和再次受托三轮均只列两名团队助手。混合轮只有校对收到且带委托标记。再次受托发问、新建和改派均被拒。主人新一轮私人收到一条，两处均见${owner.join(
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

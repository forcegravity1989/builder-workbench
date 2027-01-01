import { existsSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { runCompiledOrcaCli } from '../../../layout-owner-e2e/helpers/compiled-orca-cli'
import { evidence } from '../../support/evidence'
import { withLocalBots } from '../../support/local-bots'
import { checkMode, withMembers } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { hostName, test } from '../../support/read-only-pair'

import { prepareCard, homeFull, homeDenied } from './team-home'
import { pickers, findAll, findTeam, mentionAll, mentionTeam } from './team-pickers'

const feature = 'M527852586876898678815984845751'
const read = '双方分别运行命令行查看助手，核对只读侧栏与两种输出'
const grant = '主机授予完全访问，在原窗口及命令行区分同名助手'
const lower = '恢复只读后从两种命令行输出重新核对'
const schema = z.object({
  bots: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      specialty: z.string().nullable(),
      server: z.object({ name: z.string() }).optional(),
      chats: z.object({ home: z.boolean() }).optional()
    })
  ),
  unreachable: z.array(z.unknown()).optional()
})
async function roster(dir: string) {
  const args = ['bot', 'list']
  const text = await runCompiledOrcaCli(dir, args, 30000)
  const json = await runCompiledOrcaCli(dir, [...args, '--json'], 30000)
  expect(text.code).toBe(0)
  expect(json.code).toBe(0)
  expect(json.json?.ok).toBe(true)
  const result = schema.parse(json.json?.result)
  expect(result.unreachable ?? []).toEqual([])
  for (const bot of result.bots) {
    expect(text.stdout).toContain(`bot:${bot.id}`)
    expect(text.stdout).toContain(bot.name)
  }
  return {
    bots: result.bots,
    text: text.stdout,
    all: [text.stdout, text.stderr, json.stdout, json.stderr].join('\n')
  }
}

test.use({ trace: 'off' })
test(
  'M527852586876898678815984845751-06 · 同名助手按所在主机授权展示，命令行文本和 JSON 均按当前权限过滤',
  {
    annotation: [
      ...pointNotes(feature, {
        'discovery/cli': [read, lower],
        'discovery/full': grant,
        'discovery/search': [findAll, findTeam],
        'discovery/mention': [mentionAll, mentionTeam],
        'card/home': [homeFull, homeDenied]
      }),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description:
          '访客与主人有同名个人助手，主人另有团队助手和独有的私人助手。分别从两端命令行、访客侧栏搜索和本机聊天 @ 候选核对。'
      },
      {
        type: '前提',
        description:
          'Windows 隔离档案，已在同一提交运行 pnpm run build:cli，使用本机回环配对和临时成员身份。'
      },
      {
        type: '范围',
        description:
          '走真实命令行及授权接口。用空白会话的标题和工作区测试文件核对读取边界，不向模型发送消息，不模拟旧响应或断线。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    info.setTimeout(360000)
    expect(existsSync('out/cli/index.js'), '请从同一提交运行 pnpm run build:cli').toBe(true)
    if (
      process.env.ORCA_PAIRING_CODE ||
      process.env.ORCA_REMOTE_PAIRING ||
      process.env.ORCA_ENVIRONMENT
    ) {
      throw new Error('隔离命令行不能继承其他主机')
    }
    const { guest, host } = pair
    await withMembers(pair, projects.A, async ({ first }) => {
      const page = guest.page
      await withLocalBots(page, ['Review'], async ([local]) => {
        await withLocalBots(
          host.page,
          ['Review', 'PrivateNotes', 'TeamDocs'],
          async ([twin, privateBot, team]) => {
            const session = await host.page.evaluate(
              async ({ team, secret }) => {
                const set = await window.api.runtime.call({
                  method: 'bots.update',
                  params: { botId: team, updates: { teamVisibility: 'team' } }
                })
                if (!set.ok) {
                  throw new Error('团队助手未保存')
                }
                const chat = await window.api.runtime.call({
                  method: 'bots.chat.open',
                  params: { botId: secret }
                })
                const reply = await window.api.runtime.call({ method: 'bots.list' })
                if (!chat.ok || !reply.ok) {
                  throw new Error('无法读取助手或其原会话')
                }
                return { chat: chat.result, list: reply.result }
              },
              { team: team.id, secret: privateBot.id }
            )
            const { sessionId } = z.object({ sessionId: z.string().min(1) }).parse(session.chat)
            const records = z
              .object({
                bots: z.array(
                  z.object({
                    id: z.string(),
                    folder: z.string(),
                    folderWorkspaceId: z.string().min(1),
                    chatSessionId: z.string().nullable()
                  })
                )
              })
              .parse(session.list)
            const secret = records.bots.find((b) => b.id === privateBot.id)!
            expect(secret.chatSessionId).toBe(sessionId)
            expect(secret.folder).toMatch(/^[a-z0-9-]+$/)
            const root = realpathSync.native(host.userDataDir)
            const file = join(root, 'bots', secret.folder, 'SOUL.md')
            expect(realpathSync.native(file)).toBe(file)
            const marker = `private-role-${randomUUID()}`
            // This bot is born inside the throwaway desktop and removed by withLocalBots.
            writeFileSync(file, `${marker}\n`)
            const environment = first.target.environmentId
            const home = await prepareCard(
              host.page,
              page,
              environment,
              root,
              records.bots.find((b) => b.id === team.id)!
            )
            const mode = async (accessMode: 'team-read' | 'full') => {
              const result = await host.page.evaluate(
                (args) => window.api.mobile.setRuntimeAccessMode(args),
                { deviceId: first.target.deviceId, accessMode }
              )
              expect(result.accessMode).toBe(accessMode)
              await checkMode(pair, first, accessMode)
            }
            const list = page.locator('[data-bot-sidebar-list]')
            const remote = (id: string) =>
              list.locator(
                `[data-bot-sidebar-entry="runtime:${encodeURIComponent(environment)}/${id}"]`
              )
            const here = list.locator(`[data-bot-sidebar-entry="local/${local.id}"]`)
            const verify = async (full: boolean) => {
              await checkMode(pair, first, full ? 'full' : 'team-read')
              await expect(here.getByText(local.name, { exact: true })).toBeVisible()
              await expect(remote(team.id).getByText(team.name, { exact: true })).toBeVisible({
                timeout: 30000
              })
              const result = await roster(guest.userDataDir)
              expect(result.bots.filter((b) => !b.server).map((b) => b.id)).toEqual([local.id])
              const others = result.bots.filter((b) => b.server)
              expect(others.map((b) => b.id).sort()).toEqual(
                (full ? [twin.id, privateBot.id, team.id] : [team.id]).sort()
              )
              for (const bot of others) {
                expect(bot.server?.name).toBe(hostName)
              }
              if (full) {
                await expect(remote(twin.id).getByText(local.name, { exact: true })).toBeVisible({
                  timeout: 30000
                })
                await expect(remote(twin.id).getByText(hostName, { exact: true })).toBeVisible()
                await expect(remote(privateBot.id)).toBeVisible()
                expect(
                  result.bots
                    .filter((b) => b.name === local.name)
                    .map((b) => b.id)
                    .sort()
                ).toEqual([twin.id, local.id].sort())
                expect(others.find((b) => b.id === privateBot.id)?.specialty).toBe(marker)
                expect(result.text).toContain(marker)
              } else {
                await expect(remote(twin.id)).toHaveCount(0)
                await expect(remote(privateBot.id)).toHaveCount(0)
                expect(others[0].specialty).toBeNull()
                expect(others[0].chats).toBeUndefined()
                for (const value of [twin.id, privateBot.name, privateBot.id, marker, sessionId]) {
                  expect(result.all.includes(value)).toBe(false)
                }
              }
              return `命令行与侧栏均保留本机 Review，远端可见 ${others
                .map((b) => b.name)
                .join('、')}。`
            }
            const proof = await evidence(page, info)
            const inspect = pickers(page, proof, feature, environment, here, {
              team,
              privateBot,
              twin,
              marker
            })
            try {
              const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
              await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible()
              if (await expand.isVisible()) {
                await expand.click()
              }
              await proof.check(
                read,
                '本人可读三个助手及私人职责和主聊天，访客只有本机 Review 和远端 TeamDocs。',
                list,
                async () => {
                  const own = await roster(host.userDataDir)
                  expect(own.bots.map((b) => b.id).sort()).toEqual(
                    [twin.id, privateBot.id, team.id].sort()
                  )
                  expect(own.bots.find((b) => b.id === privateBot.id)).toMatchObject({
                    specialty: marker,
                    chats: { home: true }
                  })
                  expect(own.text).toContain(marker)
                  return `主人可见三名助手及私人职责和主聊天。${await verify(false)}`
                },
                [`${feature}/discovery/cli`]
              )
              await proof.check(
                grant,
                '两位 Review 分属本机与远端，访客可看到远端的私人职责。',
                list,
                async () => {
                  await mode('full')
                  return verify(true)
                },
                [`${feature}/discovery/full`]
              )
              await proof.check(
                homeFull,
                '两边均可读原文件、两份历史和两个标题。',
                list,
                () => home(true),
                [`${feature}/card/home`]
              )
              await inspect(true)
              await proof.check(
                lower,
                '恢复只读后，远端的两位私人助手和职责均从命令行消失。',
                list,
                async () => {
                  await mode('team-read')
                  return verify(false)
                },
                [`${feature}/discovery/cli`]
              )
              await proof.check(
                homeDenied,
                '访客五次均被拒，主人仍能逐项读回。',
                list,
                () => home(false),
                [`${feature}/card/home`]
              )
              await inspect(false)
            } finally {
              await proof.close()
            }
          }
        )
      })
    })
  }
)

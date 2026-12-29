import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { z } from 'zod'
import { BotSchema } from '../../../../src/shared/bots/bot-record-schemas'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import {
  activateBotHomeChatTab,
  installClaudeStubForGolden
} from '../../../e2e/golden-journeys/multi-window/multi-window-bot-golden-setup'
import { folderWorkspaceKey } from '../../../../src/shared/workspace/identity/workspace-scope'
import { evidence } from '../../support/evidence'
import { projectTest } from '../../support/project-links'
import { notes } from '../../support/version-projects'
import { handleStatusNotice } from '../../support/status-notice'

const test = projectTest.extend<{ stub: ReturnType<typeof installClaudeStubForGolden> }>({
  stub: async ({ projects }, provide) =>
    provide(installClaudeStubForGolden(path.dirname(projects.A))),
  launchEnv: async ({ stub }, provide) => {
    const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
    // A startup probe can run before the per-chat command setting is saved.
    const remaining = (process.env[key] ?? '')
      .split(path.delimiter)
      .filter(
        (dir) =>
          path.isAbsolute(dir) &&
          !['', '.exe', '.cmd', '.bat', '.com', '.ps1'].some((ext) =>
            existsSync(path.join(dir, `claude${ext}`))
          )
      )
    await provide({
      [key]: [stub.binDir, ...remaining].join(path.delimiter),
      CLAUDE_CODE_OAUTH_TOKEN: '',
      CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:1'
    })
  }
})

const created = z.object({
  bot: BotSchema.pick({ id: true, folder: true, folderWorkspaceId: true, templateId: true })
})
const sessionStarted = z.object({ sessionId: z.string().min(1) })

async function runtime(page: Page, method: string, params: Record<string, unknown>) {
  return page.evaluate(
    async ({ method, params }) => {
      const reply = await window.api.runtime.call({ method, params })
      if (!reply || typeof reply !== 'object' || !('result' in reply)) {
        throw new Error(`${method} 未返回结果`)
      }
      return reply.result
    },
    { method, params }
  )
}

const first = '在旧会议助手开启新聊天，发送第一条测试消息'
const second = '移走刚补齐的技能，再开一条聊天并发送另一条消息'
test(
  'M214-01 · 旧会议助手首次补齐通用技能，保留自定义脚本和新增目录，删除后不再补回',
  notes(
    'M214',
    {
      'seed/initial': first,
      'seed/remove': [first, second],
      'upgrade/edited': [first, second],
      'upgrade/added': [first, second],
      'upgrade/deleted': second
    },
    '会议助手缺少初始化记录与推送技能。修改会议脚本并给群历史技能增加目录，两次开启会话对照磁盘。',
    '本机临时助手，使用 Orca 离线 Claude 测试程序。通过助手会话接口打开聊天，从界面发送消息。',
    '只验首次补齐、用户修改和删除。未提供已知旧版原装目录，不验原装升级、真实模型或 WeLink。'
  ),
  async ({ workbenchPage: page, electronApp, stub }, info) => {
    test.setTimeout(150000)
    await handleStatusNotice(page)
    const profile = realpathSync.native(
      await electronApp.evaluate(({ app }) => app.getPath('userData'))
    )
    expect(path.dirname(profile)).toBe(realpathSync.native(os.tmpdir()))
    expect(path.basename(profile)).toMatch(/^workbench-e2e-userdata-/)
    const command = `"${stub.wrapperPath}"`
    expect(existsSync(stub.wrapperPath)).toBe(true)
    await page.evaluate(async (wrapper) => {
      await window.__store!.getState().updateSettingsOrThrow({
        nativeChatProviders: { claude: true, codex: true },
        defaultTuiAgent: 'claude',
        claudeCodeThemeSyncOffer: 'settled',
        agentCmdOverrides: { claude: wrapper }
      })
    }, command)
    expect(
      await page.evaluate(async () => (await window.api.settings.get()).agentCmdOverrides?.claude)
    ).toBe(command)
    const { bot } = created.parse(
      await runtime(page, 'bots.create', {
        name: 'Meeting test',
        agent: 'claude',
        takingOver: true,
        fromTemplate: { id: 'bw-meeting', skills: ['welink-meeting'] }
      })
    )
    const proof = await evidence(page, info)
    try {
      expect(bot.templateId).toBe('bw-meeting')
      const home = realpathSync.native(path.join(profile, 'bots', bot.folder))
      expect(path.dirname(home)).toBe(path.join(profile, 'bots'))
      const skills = path.join(home, 'skills')
      const marker = path.join(home, '.monica-welink-v1')
      const push = path.join(skills, 'welink-push')
      const file = path.join(push, 'SKILL.md')
      const original = readFileSync(file, 'utf8')
      expect(original.length).toBeGreaterThan(0)
      // Move only the disposable bot's files. Preserve the fresh install as an independent reference.
      renameSync(marker, path.join(home, 'previous-marker'))
      renameSync(push, path.join(home, 'previous-push'))
      const script = path.join(skills, 'welink-meeting', 'scripts', 'prep-command.mjs')
      const edited = `${readFileSync(script, 'utf8')}\n// CUSTOM-MEETING\n`
      writeFileSync(script, edited)
      const custom = path.join(skills, 'group-history', 'custom')
      const extra = path.join(custom, 'keep.txt')
      const history = path.join(skills, 'group-history', 'SKILL.md')
      const historyText = readFileSync(history, 'utf8')
      expect(historyText.length).toBeGreaterThan(0)
      mkdirSync(custom)
      writeFileSync(extra, 'KEEP', { flag: 'wx' })
      const verify = () => {
        expect(readFileSync(script, 'utf8')).toBe(edited)
        expect(readFileSync(extra, 'utf8')).toBe('KEEP')
        expect(readFileSync(history, 'utf8')).toBe(historyText)
        expect(existsSync(marker)).toBe(true)
      }
      const chat = page.locator('[data-native-chat-root="true"]:visible')
      const homeKey = folderWorkspaceKey(bot.folderWorkspaceId)
      const start = async (prompt: string) => {
        const { sessionId } = sessionStarted.parse(
          await runtime(page, 'bots.session.start', {
            botId: bot.id,
            agent: 'claude'
          })
        )
        await runtime(page, 'bots.chats.open', { bot: bot.id, chatId: sessionId, focus: true })
        const tab = () =>
          page.evaluate(
            ({ homeKey, sessionId }) =>
              window
                .__store!.getState()
                .unifiedTabsByWorktree[homeKey]?.find(
                  (t) => t.contentType === 'agent-session' && t.entityId === sessionId
                )?.id,
            { homeKey, sessionId }
          )
        await expect.poll(tab, { timeout: 25000 }).toBeTruthy()
        await activateBotHomeChatTab(page, homeKey, (await tab())!)
        const reply = chat.getByText('Stub reply.', { exact: true })
        await expect(chat).toBeVisible()
        await expect(reply).toHaveCount(0)
        await chat.getByRole('textbox').click()
        await page.keyboard.type(prompt)
        await chat.getByRole('button', { name: /^(发送|Send)$/i }).click()
        await expect(chat.getByText(prompt, { exact: true })).toBeVisible({ timeout: 30000 })
        await expect(reply).toBeVisible({ timeout: 30000 })
        const input = readFileSync(stub.launchLogPath.replace(/\.jsonl$/, '-inputs.jsonl'), 'utf8')
        expect(input.includes(prompt), '离线进程应收到当前聊天消息').toBe(true)
        return sessionId
      }
      let session = ''
      await proof.check(
        first,
        '已收到离线回复，推送技能与首次安装一致，原有自定义文件保留。',
        chat,
        async () => {
          expect(existsSync(marker)).toBe(false)
          expect(existsSync(push)).toBe(false)
          session = await start('First meeting check')
          expect(readFileSync(file, 'utf8')).toBe(original)
          verify()
          return '第一条聊天收到离线回复，补齐推送技能并记录初始化，会议脚本与群历史自定义文件逐字一致。'
        },
        ['M214/seed/initial', 'M214/seed/remove', 'M214/upgrade/edited', 'M214/upgrade/added']
      )
      await proof.check(
        second,
        '新会话收到回复，已移除的推送技能保持缺失，其他自定义文件不变。',
        chat,
        async () => {
          renameSync(push, path.join(home, 'removed-push'))
          expect(await start('Second meeting check')).not.toBe(session)
          expect(existsSync(push)).toBe(false)
          verify()
          return '不同会话收到第二次离线回复，推送技能仍缺失，用户修改和新增文件保留。'
        },
        ['M214/seed/remove', 'M214/upgrade/edited', 'M214/upgrade/added', 'M214/upgrade/deleted']
      )
    } finally {
      await proof.close()
      const result = await runtime(page, 'bots.delete', {
        botId: bot.id,
        deleteFolder: true
      })
      expect(result).toMatchObject({ deleted: true })
    }
  }
)

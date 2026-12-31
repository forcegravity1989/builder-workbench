import { execFileSync } from 'node:child_process'
import { brotliDecompressSync } from 'node:zlib'
import history from '../../../../src/shared/workbench/bot-skill-digests.json'
import { digestSkillTree } from '../../../../src/main/bots/bot-skill-copy-tree'
import { extractSkillBundleArchive } from '../../../../src/main/skills/bundle-archive/skill-bundle-extraction'
import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { z } from 'zod'
import { BotSchema } from '../../../../src/shared/bots/bot-record-schemas'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { activateBotHomeChatTab } from '../../../e2e/golden-journeys/multi-window/multi-window-bot-golden-setup'
import { folderWorkspaceKey } from '../../../../src/shared/workspace/identity/workspace-scope'
import { evidence } from '../../support/evidence'
import { botProviderTest as test } from '../../support/offline-bot-provider'
import { notes } from '../../support/version-projects'
import { handleStatusNotice } from '../../support/status-notice'

const previous = '21fa782c732c7d75b1724935df85204b555b3b1d'
const archiveSha = 'ae5260106cea2125a664c39ac656573b5f20275353d9e685882b293a79732afa'
const priorGroup = '91c6187430f854f033bd9c373244bea412d367f58a9437f0f39caec7e9368c81'

async function fingerprint(directory: string) {
  const tree = await digestSkillTree(directory, { allowSkippedLinks: false })
  if (tree.status !== 'ok') {
    throw new Error('无法核实技能目录中的全部文件')
  }
  return tree.digest
}

async function oldSkill(profile: string) {
  // Read the released files from the project history. Never execute code from the old bundle.
  const data = execFileSync(
    'git',
    ['show', `${previous}:src/shared/workbench/project-bot-skill-package.json`],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
  )
  const bundle = z
    .object({
      package: z.object({
        packageId: z.string(),
        versionId: z.string(),
        bundleDigest: z.string(),
        archiveSha256: z.literal(archiveSha)
      }),
      archiveBrotliBase64: z.string()
    })
    .parse(JSON.parse(data))
  const archivePath = path.join(profile, 'prior.tar.gz')
  writeFileSync(
    archivePath,
    brotliDecompressSync(Buffer.from(bundle.archiveBrotliBase64, 'base64')),
    { flag: 'wx' }
  )
  const result = await extractSkillBundleArchive({
    archivePath,
    destinationDirectory: path.join(profile, 'prior-bundle'),
    expectedArchiveSha256: archiveSha,
    expectedBundleDigest: bundle.package.bundleDigest,
    expectedPackageId: bundle.package.packageId,
    expectedVersionId: bundle.package.versionId
  })
  const original = path.join(result.skillsDirectory, 'group-history')
  expect(await fingerprint(original)).toBe(priorGroup)
  expect(history['group-history'].slice(0, -1)).toContain(priorGroup)
  return original
}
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

const check = '从已有会议助手打开新聊天，发出本轮消息，收到回复后检查原装与自改目录'
test(
  'M214-02 · 新聊天升级旧版群历史技能，保留自己改过的会议技能',
  notes(
    'M214',
    { 'upgrade/original': check },
    '在同一个已初始化的会议助手中同时保留旧版原装技能和自己改过的技能。',
    '需要本地 Git 有 21fa782c732 的旧包。按历史清单核对群历史目录，另一份会议脚本加上自定义文字。',
    '在本轮临时助手中还原旧版原装目录，使用离线 Claude 回复。逐目录比对文件摘要，不安装旧应用。'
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

      expect(existsSync(marker)).toBe(true)
      const group = path.join(skills, 'group-history')
      const meeting = path.join(skills, 'welink-meeting')
      const latest = await fingerprint(group)
      expect(latest).toBe(history['group-history'].at(-1))
      expect(latest).not.toBe(priorGroup)
      const snapshot = await oldSkill(profile)
      renameSync(group, path.join(profile, 'fresh-group-history'))
      renameSync(snapshot, group)
      expect(await fingerprint(group)).toBe(priorGroup)
      const script = path.join(meeting, 'scripts', 'prep-command.mjs')
      writeFileSync(script, `${readFileSync(script, 'utf8')}\n// TEST-LOCAL-EDIT\n`)
      const edited = await fingerprint(meeting)
      expect(history['welink-meeting']).not.toContain(edited)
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

      await proof.check(
        check,
        '群历史文件与本版全新安装一致，会议技能修改后保持原样。',
        chat,
        async () => {
          await start('Check group skills after upgrade')
          expect(await fingerprint(group)).toBe(latest)
          expect(await fingerprint(meeting)).toBe(edited)
          return '收到本轮回复，旧版群历史目录已经更新为本版全部文件，会议目录仍与自改后逐文件一致。'
        },
        ['M214/upgrade/original']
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

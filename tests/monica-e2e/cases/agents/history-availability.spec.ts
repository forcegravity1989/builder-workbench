import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, evidence } from '../../support/evidence'
import { notes } from '../../support/version-projects'

const action = '移除本机检测结果中的 Claude，重新筛选历史并核对原记录'
test(
  'M112-01 · 本机安装清单不再包含 Claude 时，仍能筛出原聊天',
  notes(
    'M112',
    { 'filter/uninstalled': action },
    '写入一份本机原生会话记录，切换安装清单后从右侧历史筛选。',
    '独立桌面目录，初始检测包含 Claude、Gemini 和 Codex，只有 Claude 有旧记录。',
    '使用真实历史文件和扫描器，模拟清单变化。不卸载软件、不访问第二台主机、不发送消息。'
  ),
  async ({ workbenchPage: page, electronApp }, info) => {
    const { home, userData } = await electronApp.evaluate(({ app }) => ({
      home: app.getPath('home'),
      userData: app.getPath('userData')
    }))
    expect(path.basename(userData)).toMatch(/^workbench-e2e-userdata-/)
    expect(realpathSync.native(home)).toBe(realpathSync.native(path.join(userData, 'home')))
    const cwd = await page.evaluate(() => {
      const s = window.__store!.getState()
      return s.worktreesByRepo[s.activeRepoId!]!.find((w) => w.id === s.activeWorktreeId)!.path
    })
    const sessionId = randomUUID()
    const title = '核对本机历史中的交付说明'
    const dir = path.join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      path.join(dir, `${sessionId}.jsonl`),
      `${JSON.stringify({
        type: 'user',
        sessionId,
        timestamp: new Date().toISOString(),
        cwd,
        message: { role: 'user', content: title }
      })}\n`,
      { flag: 'wx' }
    )
    async function scan() {
      return page.evaluate(async (sid) => {
        const result = await window.api.aiVault.listSessions({
          executionHostScope: 'local',
          force: true
        })
        return result.sessions
          .filter((s) => s.sessionId === sid)
          .map((s) => ({
            agent: s.agent,
            title: s.title,
            id: s.sessionId,
            host: s.executionHostId ?? 'local'
          }))
      }, sessionId)
    }
    const expected = [{ agent: 'claude', title, id: sessionId, host: 'local' }]
    await expect.poll(scan).toEqual(expected)
    const options = page.getByRole('button', {
      name: /会话历史查看选项|Session History view options/i
    })
    const option = (name: RegExp) => page.getByRole('menuitemcheckbox', { name })
    const row = page
      .locator('[data-index]')
      .filter({ has: page.getByText(title, { exact: true }) })
      .last()
    async function inventory(before: boolean) {
      await page.evaluate((before) => {
        const store = window.__store!
        store.setState({ detectedAgentIds: before ? ['claude', 'gemini', 'codex'] : ['codex'] })
        const s = store.getState()
        s.setRightSidebarOpen(true)
        s.setRightSidebarTab('vault')
      }, before)
    }
    const proof = await evidence(page, info)
    try {
      await inventory(true)
      await expect(row).toBeVisible()
      await options.click()
      for (const name of [/Claude/i, /Gemini/i, /Codex/i]) {
        await expect(option(name)).toBeVisible()
      }
      await page.keyboard.press('Escape')
      await proof.check(
        action,
        '只安装的 Codex 和只有历史的 Claude 均可选，既无安装也无记录的 Gemini 消失。只选 Claude 后原聊天仍在。',
        row,
        async () => {
          await inventory(false)
          await options.click()
          await expect(option(/Gemini/i)).toHaveCount(0)
          await expect(option(/Codex/i)).toBeVisible()
          await page.getByRole('menuitem', { name: /^(清除|Clear)$/i }).click()
          const claude = option(/Claude/i)
          await expect(claude).not.toBeChecked()
          await expect(row).toHaveCount(0)
          await claude.click()
          await expect(claude).toBeChecked()
          await expect(option(/Codex/i)).not.toBeChecked()
          await page.keyboard.press('Escape')
          await expect(row).toBeVisible()
          expect(await page.evaluate(() => window.__store!.getState().detectedAgentIds)).toEqual([
            'codex'
          ])
          expect(await scan()).toEqual(expected)
          return `清空后原行消失，只选 Claude 后重新出现，扫描的本机会话编号未变。${await row.innerText()}`
        },
        ['M112/filter/uninstalled']
      )
    } finally {
      await proof.close()
    }
  }
)

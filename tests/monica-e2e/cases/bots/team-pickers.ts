import type { Locator, Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import type { evidence } from '../../support/evidence'
import { hostName } from '../../support/read-only-pair'

export const findAll = '完全访问时，按姓名和角色文件中的专属词搜索远端助手'
export const findTeam = '恢复只读，重搜原姓名和专属词，另查团队助手'
export const mentionAll = '完全访问时在本机聊天输入 @，核对三名远端候选'
export const mentionTeam = '恢复只读后重开同一聊天的 @ 菜单并检索远端助手'

type Person = { id: string; name: string }

export function pickers(
  page: Page,
  proof: Awaited<ReturnType<typeof evidence>>,
  feature: string,
  environment: string,
  here: Locator,
  people: { team: Person; privateBot: Person; twin: Person; marker: string }
) {
  const { team, privateBot, twin, marker } = people
  const panel = page.locator('[data-bot-sidebar-search]:visible')
  const field = panel.locator('input[type=search]')
  const result = panel.locator('[data-bot-search-result]')
  const botKey = (bot: Person) => `runtime:${encodeURIComponent(environment)}/${bot.id}`
  async function search(full: boolean) {
    await proof.check(
      full ? findAll : findTeam,
      full
        ? '专属词和私人助手名称都只命中本人的远端助手。'
        : '名称、专属词均无匹配，团队助手按同一远端编号命中。',
      panel,
      async () => {
        await page.locator('[data-bot-sidebar-search-toggle]:visible').click()
        async function lookup(query: string, expected: Person | null) {
          await field.fill(query)
          await expect(field).toHaveValue(query)
          if (expected) {
            await expect(result).toHaveCount(1)
            await expect(result).toHaveAttribute('data-bot-search-result', botKey(expected))
            await expect(result).toContainText(expected.name)
          } else {
            await expect(result).toHaveCount(0)
            // The empty state has a second clear action in the results pane below the input.
            await expect(
              panel.locator(':scope > div:nth-child(2)').getByRole('button')
            ).toBeVisible()
          }
        }
        await lookup(team.name, team)
        await lookup(privateBot.name, full ? privateBot : null)
        await lookup(marker, full ? privateBot : null)
        return full
          ? '按名称和专属职责都找到 PrivateNotes，TeamDocs 也可查。'
          : '仅能查到 TeamDocs，旧名字和专属职责都没有匹配。'
      },
      [`${feature}/discovery/search`]
    )
    await field.press('Escape')
    await expect(panel).toHaveCount(0)
  }
  const menu = page.locator('[role=listbox][data-focus-behavior="composer-suggestions"]:visible')
  const remote = menu
    .getByRole('option')
    .filter({ has: page.getByTitle(hostName, { exact: true }) })
  async function mention(full: boolean) {
    const input = page.locator('[data-native-chat-root="true"]:visible').getByRole('textbox')
    await proof.check(
      full ? mentionAll : mentionTeam,
      full
        ? '三名远端助手都可选，能查到 PrivateNotes。'
        : '同一主机只有 TeamDocs 可选。按原名查询私人助手无结果。',
      menu,
      async () => {
        await here.locator('[data-worktree-card-surface]').first().click()
        await expect(input).toBeVisible({ timeout: 30000 })
        await input.click()
        await page.keyboard.type('@')
        const expected = full ? [team, twin, privateBot] : [team]
        await expect(remote).toHaveCount(expected.length)
        for (const bot of expected) {
          const option = remote.filter({ hasText: bot.name })
          await expect(option).toBeVisible()
          await expect(option).toBeEnabled()
        }
        await page.keyboard.type(privateBot.name)
        if (full) {
          await expect(remote).toHaveCount(1)
          await expect(remote).toContainText(privateBot.name)
        } else {
          await expect(remote).toHaveCount(0)
          await expect(menu.getByRole('option')).toHaveCount(0)
          await expect(menu).toContainText(privateBot.name)
        }
        await page.keyboard.press('Control+a')
        await page.keyboard.press('Backspace')
        await page.keyboard.type(`@${team.name}`)
        await expect(remote).toHaveCount(1)
        await expect(remote).toContainText(team.name)
        await expect(remote).toBeEnabled()
        return full
          ? '三名远端助手可选，两次按名称查询分别定位私人和团队助手。'
          : '远端仅可选择 TeamDocs，PrivateNotes 已无匹配。未发送。'
      },
      [`${feature}/discovery/mention`]
    )
    await remote.click()
    await expect(menu).toHaveCount(0)
    await expect(input.locator(`[data-native-chat-bot-mention="${team.id}"]`)).toHaveCount(1)
    await input.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Backspace')
  }
  return async (full: boolean) => {
    await search(full)
    await mention(full)
  }
}

import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test } from '../../support/read-only-pair'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { handleStatusNotice } from '../../support/status-notice'

const flat = '仅有本机时打开自动化筛选器的主机列表'
const grouped = '接入同名主机后重新打开主机筛选'
const pick = ['展开第一组并只选本机', '清除选择后展开第二组并只选远端']
const titles = ['本机周报样本', '远端会议样本']

// As in Orca's seedAutomations, use the real owner RPC with scheduling disabled.
async function seed(page: Page, path: string, name: string) {
  await page.evaluate(
    async ({ path, name }) => {
      const added = await window.api.repos.add({ path })
      if ('error' in added) {
        throw new Error('临时仓库登记失败')
      }
      const result = await window.api.runtime.call({
        method: 'automation.create',
        params: {
          name,
          prompt: 'Print the example label',
          repo: `id:${added.repo.id}`,
          agentId: 'codex',
          rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
          dtstart: Date.parse('2099-01-01T09:00:00Z'),
          timezone: 'UTC',
          enabled: false
        }
      })
      if (!result.ok) {
        throw new Error('临时自动化创建失败')
      }
      await window.__store!.getState().fetchRepos({ runtimeEnvironmentId: null })
    },
    { path, name }
  )
}

test.use({ trace: 'off' })
test(
  'M129-01 · 接入同名主机后按授权方折叠，分别选择只列出各自的自动化',
  {
    annotation: [
      ...pointNotes('M129', { 'host/one': flat, 'host/many': grouped, 'host/same': pick }),
      { type: '场景', description: '访客先看本机自动化，再连接同名主机，对照两组中各自的任务。' },
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description: 'Windows 回环配对，两个隔离桌面各有一个临时项目和一条已停用的自动化。'
      },
      {
        type: '范围',
        description:
          '核对授权方自身同名的筛选结果，不含超过 50 项搜索、旧任务、SSH、物理双机或执行任务。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const page = pair.guest.page
    await handleStatusNotice(page)
    await seed(page, projects.A, titles[0])
    await seed(pair.host.page, projects.B, titles[1])
    await page.evaluate(() =>
      window.__store!.getState().updateSettingsOrThrow({ showAutomationsButton: true })
    )
    const rows = page.locator('[data-automation-row-id]:visible')
    const filter = page.locator('[data-rail-page-filter]:visible')
    const host = page.getByRole('menuitem', { name: /^(主机|Host)$/i })
    const all = page.getByRole('menuitemcheckbox', { name: /^(所有主机|All hosts)$/i })
    const menu = page.getByRole('menu').filter({ has: all })
    const groups = menu.locator('[role=menuitem][aria-expanded]')
    const open = async () => {
      await filter.click()
      await host.press('ArrowRight')
      await expect(all).toBeVisible()
    }
    const close = async () => {
      await page.keyboard.press('Escape')
      await expect(all).toBeHidden()
      if (await host.isVisible()) {
        await page.keyboard.press('Escape')
      }
      await expect(host).toBeHidden()
    }
    const proof = await evidence(page, info)
    let name = ''
    try {
      await proof.check(
        flat,
        '只列出所有主机和本机选项，没有折叠分组。',
        menu,
        async () => {
          await page.getByRole('button', { name: /^(自动化|Automations)$/i }).click()
          await expect(rows).toHaveCount(1, { timeout: 30000 })
          await expect(rows).toContainText(titles[0])
          await open()
          await expect(groups).toHaveCount(0)
          const choices = menu.getByRole('menuitemcheckbox')
          await expect(choices).toHaveCount(2)
          name = (await choices.nth(1).innerText()).trim()
          expect(name).toMatch(/^(本地 Windows|Local Windows|本机|此计算机|此电脑|This computer)$/i)
          return `本机平铺显示为「${name}」。`
        },
        ['M129/host/one']
      )
      await close()
      const link = await fullDesktopPair(pair, name)
      try {
        await link.connect(false)
        await proof.check(
          grouped,
          '两条自动化都可见，同名授权方分成两组，默认均收起。',
          menu,
          async () => {
            if (
              (await page.evaluate(() => window.__store!.getState().activeView)) !== 'automations'
            ) {
              await page.getByRole('button', { name: /^(自动化|Automations)$/i }).click()
            }
            await expect(rows).toHaveCount(2, { timeout: 30000 })
            for (const title of titles) {
              await expect(rows.filter({ hasText: title })).toHaveCount(1)
            }
            await open()
            await expect(groups).toHaveCount(2)
            for (const group of [groups.first(), groups.last()]) {
              await expect(group.getByText(name, { exact: true })).toBeVisible()
              await expect(group).toHaveAttribute('aria-expanded', 'false')
            }
            await expect(menu.getByRole('menuitemcheckbox')).toHaveCount(1)
            return `两个「${name}」组均收起，主列表同时显示两端任务。`
          },
          ['M129/host/many']
        )
        for (const i of [0, 1]) {
          await proof.check(
            pick[i],
            `只留下「${titles[i]}」，另一个同名主机的任务不可见。`,
            page.locator('body'),
            async () => {
              if (i === 1) {
                await open()
                await all.click()
                await expect(rows).toHaveCount(2)
              }
              const group = groups.nth(i)
              await group.click()
              await expect(group).toHaveAttribute('aria-expanded', 'true')
              const choice = menu.getByRole('menuitemcheckbox', { name, exact: true })
              await expect(choice).toHaveCount(1)
              await choice.click()
              await expect(choice).toHaveAttribute('aria-checked', 'true')
              await close()
              await expect(rows).toHaveCount(1)
              await expect(rows).toContainText(titles[i])
              return `仅有「${titles[i]}」。`
            },
            ['M129/host/same']
          )
        }
      } finally {
        await link.revoke()
      }
    } finally {
      await proof.close()
    }
  }
)

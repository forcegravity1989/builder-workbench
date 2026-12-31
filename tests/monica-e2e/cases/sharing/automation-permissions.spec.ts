import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { checkMode, withMembers } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { test, hostName } from '../../support/read-only-pair'

const stages = ['首次只读', '在线升权后', '在线收权后']
const automationActions = stages.map((stage) => `${stage}新建自动化，核对存储和调度主机`)

async function checkDestination(
  page: Page,
  proof: Awaited<ReturnType<typeof evidence>>,
  stage: number
) {
  const fullAccess = stage === 1
  const local = /^(本地 Windows|此计算机|本机|此电脑|Local Windows|This computer)$/i
  const option = page.getByRole('option').filter({ has: page.getByText(hostName, { exact: true }) })
  const editor = page.getByRole('dialog', { name: /^(创建自动化|Create automation)$/i })
  const destination = editor.getByRole('combobox', { name: /^(主机|Host)$/i })
  const stored = editor.getByText(/由 .+ 存储和调度|Stored and scheduled by .+/i)
  await proof.check(
    automationActions[stage],
    fullAccess
      ? '先选本机，再选共享主机，两次调度说明都跟随选择。'
      : '显示由本机存储和调度，不提供只读主机选择。',
    stored,
    async () => {
      await page
        .getByRole('navigation', { name: 'Monica 导航' })
        .getByRole('button', { name: /^(自动化|Automations)$/i })
        .click()
      await page.getByRole('button', { name: /^(新建自动化|New Automation)$/i }).click()
      await expect(editor).toBeVisible()
      if (fullAccess) {
        await destination.click()
        const here = page.getByRole('option').filter({ has: page.getByText(local) })
        await expect(here).toBeEnabled()
        await here.click()
      }
      await expect(stored).toContainText(
        /本地 Windows|此计算机|本机|此电脑|Local Windows|This computer/i
      )
      if (fullAccess) {
        await destination.click()
        await expect(option).toBeEnabled()
        await option.click()
        await expect(destination).toContainText(hostName)
        await expect(stored).toContainText(hostName)
      } else {
        await expect(destination).toHaveCount(0)
        await expect(editor).not.toContainText(hostName)
      }
      return await stored.innerText()
    },
    ['M091/picker/automation']
  )
  await page.keyboard.press('Escape')
  await expect(editor).toBeHidden()
  await page.evaluate(() => window.__store!.getState().closeAutomationsPage())
}

test.use({ trace: 'off' })
test(
  'M091-07 · 只读时自动化由本机调度，在线升权后可选远端，收权后恢复本机',
  {
    annotation: [
      ...pointNotes('M091', { 'picker/automation': automationActions }),
      { type: '环境', description: '本机双进程' },
      { type: '前提', description: 'Windows 回环配对，主机和访客各有一个能承载自动化的独立项目。' },
      { type: '场景', description: '主人在线升降权，访客每次重新打开自动化编辑器，核对调度主机。' },
      { type: '范围', description: '只查目标选择和调度说明，不提交或运行自动化，不验证跨机。' }
    ]
  },
  async ({ pair, projects }, info) => {
    await withMembers(pair, projects.A, async ({ first, list }) => {
      const page = pair.guest.page
      const row = list.getByLabel(first.name, { exact: true })
      await page.evaluate(async (path) => {
        const added = await window.api.repos.add({ path })
        if ('error' in added) {
          throw new Error('访客本机对照项目登记失败')
        }
        const store = window.__store!.getState()
        await store.fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
        await store.updateSettingsOrThrow({ showAutomationsButton: true })
      }, projects.B)
      const watch = await page.evaluateHandle((id) => {
        const state = {
          interruptions: 0,
          stop: window.api.runtimeEnvironments.onStatusChanged((s) => {
            if (s.environmentId === id && (s.retired || s.transport !== 'ready')) {
              state.interruptions++
            }
          })
        }
        return state
      }, first.target.environmentId)
      const proof = await evidence(page, info)
      try {
        for (const phase of [0, 1, 2]) {
          if (phase) {
            await row
              .getByText(phase === 1 ? /^(完全访问|Full access)$/i : /^(只读|Read-only)$/i)
              .click()
          }
          await checkMode(pair, first, phase === 1 ? 'full' : 'team-read')
          await checkDestination(page, proof, phase)
          expect(await watch.evaluate((w) => w.interruptions)).toBe(0)
        }
      } finally {
        await watch.evaluate((w) => w.stop())
        await proof.close()
      }
    })
  }
)

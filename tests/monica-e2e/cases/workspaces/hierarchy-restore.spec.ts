import path from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import type { Page, Locator } from '@playwright/test'
import { getE2ECompletedOnboardingProfile } from '../../../e2e/app-fixtures/e2e-completed-onboarding-profile'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { dismissSetupScriptPrompts } from '../../../e2e/workspaces/sidebar/sidebar-setup-prompt'
import { evidence } from '../../support/evidence'
import { prepareReveal } from '../../support/reveal-current'
import { versionRestart } from '../../support/version-restart'
import { notes } from '../../support/version-projects'

const test = versionRestart((dir) => {
  const file = path.join(dir, 'orca-data.json')
  const data = JSON.parse(readFileSync(file, 'utf8'))
  // Keep the card type constant while migrating a profile without a hierarchy preference.
  const profile = getE2ECompletedOnboardingProfile()
  data.settings.experimentalNewWorktreeCardStyle = profile.settings.experimentalNewWorktreeCardStyle
  data.settings.experimentalWorktreeCardV2 = profile.settings.experimentalWorktreeCardV2
  data.ui = { ...data.ui, worktreeCardsV2IntroNoticeSeen: true }
  delete data.settings.workbenchEmphasizeProjectHierarchy
  data.settings.theme = 'dark'
  writeFileSync(file, JSON.stringify(data))
})
const original = '打开未选择过层级样式的旧配置'
const search = '在外观中搜索项目层级样式并选择强调'
const compare = '返回列表对照普通项目与固定区、版本区'
const restart = '正常退出后重新打开原项目'
const other = '改为按状态分组，切回默认再切换为强调'

function mainRow(page: Page, id: string) {
  return page.locator(`[data-worktree-sidebar] [role=option][data-worktree-id="${id}"]`)
}
async function measure(row: Locator) {
  await expect(row.locator('[data-worktree-card-v2]')).toBeVisible()
  return row.locator('[data-worktree-title-inline-rename]').evaluate((el) => ({
    font: getComputedStyle(el).fontSize,
    inset: getComputedStyle(el.closest('[data-worktree-card-surface]')!).paddingLeft
  }))
}
test(
  'M205-02 · 从旧配置搜索并开启强调，重启后保留项目缩进，固定区和版本区不变',
  notes(
    'M205',
    {
      'preference/upgrade': original,
      'preference/search': search,
      'preference/restart': [compare, restart],
      'hierarchy/pinned': [original, compare],
      'hierarchy/version': [original, compare],
      'hierarchy/other': other
    },
    '切换层级偏好，比较计划在固定和版本两区的卡片，重启后按状态分组。',
    '旧档已启用新版卡片和深色主题，未保存层级样式。主工作树与已固定的季度计划同时可见。',
    '检查当前界面语言搜索、新版卡片字号和内边距，未覆盖嵌套群、文件夹及经典卡片。'
  ),
  async ({ shell, seededRepoPath }, info) => {
    const page = shell.page
    const ui = await prepareReveal(page, seededRepoPath, true)
    await ui.prepare()
    const id = await page.evaluate(() => {
      const s = window.__store!.getState()
      return s.worktreesByRepo[s.activeRepoId!].find((w) => w.isMainWorktree)!.id
    })
    const main = mainRow(page, id)
    const pinned = ui.sidebar.locator('[role=option][data-worktree-section-key="pinned"]')
    const version = ui.sidebar.locator(
      '[data-workbench-version-section] [role=option][data-worktree-id]'
    )
    const pair = () => Promise.all([measure(pinned), measure(version)])
    const style = page.getByRole('radiogroup', {
      name: /^(项目层级样式|Project hierarchy style)$/i
    })
    const proof = await evidence(page, info)
    const areas = ['M205/hierarchy/pinned', 'M205/hierarchy/version']
    const saved = ['M205/preference/restart']
    const standard = { font: '13px', inset: '10px' }
    const emphasized = { font: '12px', inset: '19px' }
    let baseline: Awaited<ReturnType<typeof pair>>
    try {
      await proof.check(
        original,
        '普通卡片仍为默认样式，记录固定区和版本区两张计划卡片。',
        ui.sidebar,
        async () => {
          const settings = await page.evaluate(() => window.api.settings.get())
          expect(settings.theme).toBe('dark')
          expect(settings.workbenchEmphasizeProjectHierarchy ?? false).toBe(false)
          expect(await measure(main)).toEqual(standard)
          for (const row of [pinned, version]) {
            await expect(row).toContainText('季度计划')
          }
          baseline = await pair()
          return `主树 13px、左内边距 10px。固定区和版本区分别为 ${baseline.map((b) => `${b.font} / ${b.inset}`).join('、')}。`
        },
        ['M205/preference/upgrade', ...areas]
      )
      await proof.check(
        search,
        '搜索命中外观中的层级样式，原选择默认，可改为强调。',
        style,
        async () => {
          await page.getByRole('button', { name: /^(设置|Settings)$/i }).click()
          const appearance = page.getByRole('button', { name: /^(外观|Appearance)$/i })
          await appearance.click()
          const name = (await appearance.innerText()).includes('外观')
            ? '项目层级样式'
            : 'Project hierarchy style'
          await page.getByRole('combobox', { name: /^(搜索设置|Search settings)$/i }).fill(name)
          await page
            .getByRole('option')
            .filter({ has: page.getByText(name, { exact: true }) })
            .click()
          await expect(style).toBeInViewport()
          await expect(style.getByRole('radio', { name: /^(默认|Default)$/i })).toBeChecked()
          const on = style.getByRole('radio', { name: /^(强调|Emphasized)$/i })
          await on.click()
          await expect(on).toBeChecked()
          return `搜索「${name}」后已选「${await on.innerText()}」。`
        },
        ['M205/preference/search']
      )
      await proof.check(
        compare,
        '普通卡片调整为 12px、19px，另外两区的数值不变。',
        ui.sidebar,
        async () => {
          await page.getByRole('button', { name: /^(关闭设置|Close settings)$/i }).click()
          await expect.poll(() => measure(main)).toEqual(emphasized)
          expect(await pair()).toEqual(baseline)
          expect(
            await page.evaluate(
              async () => (await window.api.settings.get()).workbenchEmphasizeProjectHierarchy
            )
          ).toBe(true)
          return '主树字号 12px、左内边距 19px，固定区和版本区与原记录一致。'
        },
        [...areas, ...saved]
      )
    } finally {
      await proof.close()
    }
    const next = await shell.restart()
    await dismissSetupScriptPrompts(next)
    const after = await evidence(next, info)
    const row = mainRow(next, id)
    try {
      await after.check(
        restart,
        '原主树仍为新版卡片，字号和内边距保留强调值。',
        row,
        async () => {
          expect(
            await next.evaluate(
              async () => (await window.api.settings.get()).workbenchEmphasizeProjectHierarchy
            )
          ).toBe(true)
          const now = await measure(row)
          expect(now).toEqual(emphasized)
          return `重启后字号 ${now.font}，内边距 ${now.inset}。`
        },
        saved
      )
      await after.check(
        other,
        '按状态分组时同一主树不受强调开关影响。',
        row,
        async () => {
          await next.evaluate(() => window.__store!.getState().setGroupBy('workspace-status'))
          await expect(next.locator('[data-repo-header-id]:visible')).toHaveCount(0)
          const before = await measure(row)
          expect(before.font).toBe('13px')
          for (const value of [false, true]) {
            await next.evaluate(
              (value) =>
                window
                  .__store!.getState()
                  .updateSettingsOrThrow({ workbenchEmphasizeProjectHierarchy: value }),
              value
            )
            expect(await next.evaluate(() => window.__store!.getState().groupBy)).toBe(
              'workspace-status'
            )
            expect(
              await next.evaluate(
                async () => (await window.api.settings.get()).workbenchEmphasizeProjectHierarchy
              )
            ).toBe(value)
            expect(await measure(row)).toEqual(before)
          }
          return `状态分组两次切换均为 ${before.font}，内边距 ${before.inset}。`
        },
        ['M205/hierarchy/other']
      )
    } finally {
      await after.close()
    }
  }
)

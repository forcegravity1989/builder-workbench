import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { prepareWorktree } from './card'
import { git, plan, versionFailure, versionTest } from './version-projects'

const version = 'v8.7'
const branch = `bw/${version}/plan`
// Binding a generic secondary branch is insufficient. The material reader also checks Git.
export const revealTest = versionTest((repo) => {
  plan(repo, version)
  git(repo, 'worktree', 'add', '-b', branch, `${repo}-plan`, 'main')
}, 2)

export async function prepareReveal(page: Page, repo: string, pinned: boolean) {
  const tree = await prepareWorktree(page, repo, '季度计划', branch)
  const sidebar = page.locator('[data-sidebar-content-shell]:visible')
  const section = sidebar.locator('[data-workbench-version-section]')
  const directory = section.locator(':scope > [role=button][aria-expanded]')
  const project = section.locator('[data-workbench-versions] > [role=button][aria-expanded]')
  const release = section.getByRole('button', { name: `${version} 展开或收起`, exact: true })
  const plan = section.getByRole('button', { name: `${version} 计划会话展开或收起`, exact: true })
  const pinnedHeader = sidebar.locator('[data-workspace-pin-drop-target][aria-expanded]')
  const reveal = page.getByRole('button', { name: /^(显示当前项|Reveal current)$/i })
  const versionCard = section.locator(`[role=option][data-worktree-id="${tree.id}"]`)
  const fixedCard = sidebar.locator(
    `[role=option][data-worktree-id="${tree.id}"][data-worktree-section-key="pinned"]`
  )
  const target = pinned ? fixedCard : versionCard

  async function checkCurrent() {
    const current = await page.evaluate((id) => {
      const state = window.__store!.getState()
      const worktree = state.getKnownWorktreeById(id)
      return {
        active: state.activeWorktreeId,
        binding: worktree?.workbenchVersionBinding,
        pinned: Boolean(worktree?.isPinned),
        duplicate: state.settings?.showPinnedWorktreesInGroups
      }
    }, tree.id)
    expect(current).toMatchObject({
      active: tree.id,
      binding: { version, workflow: 'plan' },
      pinned,
      duplicate: pinned
    })
    expect(tree.read()).toEqual(tree.before)
    return `当前工作区仍是「季度计划」，绑定 ${current.binding?.version}，分支 ${tree.before.branch}。`
  }

  async function prepare() {
    await page.evaluate(() =>
      window.__store!.getState().markContextualToursSeen(['workbench-plan'])
    )
    await tree.card.click()
    await expect(tree.card).toHaveAttribute('aria-current', 'page')
    await page.evaluate(
      async ({ id, version, pinned }) => {
        const state = window.__store!.getState()
        await state.updateSettingsOrThrow({
          workbenchShowVersionDirectory: true,
          showPinnedWorktreesInGroups: pinned
        })
        const result = await state.updateWorktreeMeta(
          id,
          { workbenchVersionBinding: { schema: 1, version, workflow: 'plan' }, isPinned: pinned },
          { executionHostId: state.getKnownWorktreeById(id)?.hostId ?? 'local' }
        )
        if (!result.ok) {
          throw new Error(result.error)
        }
      },
      { id: tree.id, version, pinned }
    )
    for (const row of [directory, project, release, plan]) {
      await expect(row).toBeVisible()
      if ((await row.getAttribute('aria-expanded')) === 'false') {
        await row.click()
      }
      await expect(row).toHaveAttribute('aria-expanded', 'true')
    }
    await expect(versionCard).toBeVisible()
    await expect(versionCard).toHaveAttribute('aria-current', 'page')
    await expect(versionCard).toContainText('季度计划')
    if (pinned) {
      await expect(fixedCard).toBeVisible()
      await expect(fixedCard).toHaveAttribute('aria-current', 'page')
    } else {
      await expect(fixedCard).toHaveCount(0)
    }
    await expect(target).not.toHaveAttribute('data-scroll-reveal-highlight', 'true')
    return `版本目录中可见当前卡片，已固定区有 ${await fixedCard.count()} 张同一工作区卡片。${await checkCurrent()}`
  }

  async function collapse() {
    if (pinned) {
      await release.click()
      await expect(release).toHaveAttribute('aria-expanded', 'false')
      await expect(versionCard).toBeHidden()
      await pinnedHeader.click()
      await expect(pinnedHeader).toHaveAttribute('aria-expanded', 'false')
      await expect(fixedCard).toBeHidden()
      await expect(release).toHaveAttribute('aria-expanded', 'false')
    } else {
      for (const row of [plan, release, project, directory]) {
        await row.click()
        await expect(row).toHaveAttribute('aria-expanded', 'false')
        await expect(versionCard).toBeHidden()
      }
    }
    await expect(reveal).toBeEnabled()
    return `${pinned ? '版本和已固定区均已收起。' : '计划行、版本、项目和版本区依次收起。'}${await checkCurrent()}`
  }

  async function locate() {
    return verifyTarget(() => reveal.click())
  }

  async function verifyTarget(trigger: () => Promise<void>) {
    // The 1.5s flash may end before the confirmation dialog finishes closing.
    // Observe the exact row from the click, including when it is remounted.
    const [highlighted] = await Promise.all([
      target
        .and(page.locator('[data-scroll-reveal-highlight="true"]'))
        .waitFor({ state: 'visible', timeout: 8000 })
        .then(
          () => true,
          (error: unknown) => {
            if (error instanceof Error && error.name === 'TimeoutError') {
              return false
            }
            throw error
          }
        ),
      trigger()
    ])
    await expect(target).toBeInViewport({ ratio: 0.95 })
    await expect(target).toHaveAttribute('aria-current', 'page')
    await expect(target).toContainText('季度计划')
    if (pinned) {
      await expect(pinnedHeader).toHaveAttribute('aria-expanded', 'true')
      await expect(release).toHaveAttribute('aria-expanded', 'false')
      await expect(versionCard).toBeHidden()
    } else {
      for (const row of [directory, project, release, plan]) {
        await expect(row).toHaveAttribute('aria-expanded', 'true')
      }
      await expect(fixedCard).toHaveCount(0)
    }
    const label = await target.locator('[data-worktree-title-inline-rename]').innerText()
    const actual = `${pinned ? '已固定区' : '版本计划目录'}重新展开，「${label}」已在视口内。${await checkCurrent()}`
    if (!highlighted) {
      throw await versionFailure(section, `${actual}未观察到该卡片短暂高亮。`)
    }
    return `${actual}已观察到定位高亮。`
  }
  const dialog = page.getByRole('dialog', { name: /显示隐藏的工作区|Reveal hidden workspace/i })
  async function hidden() {
    await page.evaluate(async () => {
      const state = window.__store!.getState()
      state.setHideDetachedHeadWorkspaces(true)
      await state.updateSettingsOrThrow({ workbenchShowVersionDirectory: false })
    })
    await expectHidden()
    return `版本目录和当前工作树卡片均隐藏，已筛掉分离头工作树。${await checkCurrent()}`
  }
  async function expectHidden() {
    await expect(section).toBeHidden()
    await expect(tree.card).toBeHidden()
    await expect.poll(readFilters).toEqual({ directory: false, detached: true })
  }
  function readFilters() {
    return page.evaluate(() => {
      const state = window.__store!.getState()
      return {
        directory: state.settings?.workbenchShowVersionDirectory,
        detached: state.hideDetachedHeadWorkspaces
      }
    })
  }
  async function ask() {
    await reveal.click()
    await expect(dialog).toBeVisible()
    await expectHidden()
    return await dialog.innerText()
  }
  async function cancel() {
    await dialog.getByRole('button', { name: /保留筛选条件|Keep filters/i }).click()
    await expect(dialog).toBeHidden()
    await expectHidden()
    return `目录仍关闭，分离头筛选保留。${await checkCurrent()}`
  }
  async function confirm() {
    const result = await verifyTarget(async () => {
      await dialog.getByRole('button', { name: /调整并显示|Adjust & reveal/i }).click()
      await expect(dialog).toBeHidden()
      await expect.poll(readFilters).toEqual({ directory: true, detached: true })
    })
    return `${result}已显示版本目录，仍隐藏分离头。`
  }
  return { sidebar, prepare, collapse, locate, dialog, hidden, ask, cancel, confirm }
}

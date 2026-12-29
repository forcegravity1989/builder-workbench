import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { expectVisibleContent, hoverActions, prepareWorktree } from './card'

export async function prepareActions(page: Page, repo: string) {
  const tree = await prepareWorktree(page, repo, '审阅草稿')
  const { card, id } = tree
  const actions = card.locator('[data-worktree-card-quick-actions]')
  const pin = actions.getByRole('button', { name: /^(固定|Pin)$/i })
  const unpin = actions.getByRole('button', { name: /^(取消固定|Unpin)$/i })
  const remove = card.getByRole('button', { name: /^(删除工作区|Delete workspace)$/i })
  const time = card.locator('[data-worktree-card-slot="time"]')
  const title = card.locator('[data-worktree-title-inline-rename]')
  const editor = card.locator('[data-worktree-title-rename-input]')
  const group = 'data-worktree-section-key'

  async function showTime() {
    await page.mouse.move(1, 1)
    await expect(actions).toHaveCSS('opacity', '0')
    await expect(actions).toHaveCSS('pointer-events', 'none')
    await expect(time).toBeVisible()
    await expectVisibleContent(time)
    await expect(time).toHaveText(/\S/)
    return `快捷操作已收起，卡片右侧显示时间「${await time.innerText()}」。`
  }

  async function checkGroup(section: string) {
    await expect(card).toHaveAttribute(group, section)
    const pinned = section === 'pinned'
    await expect
      .poll(() =>
        page.evaluate(
          (id) => Boolean(window.__store!.getState().getKnownWorktreeById(id)?.isPinned),
          id
        )
      )
      .toBe(pinned)
    const button = pinned ? unpin : pin
    await hoverActions(card, button)
    // Trial clicks leave the pointer over the button. Keep the card hovered without its tooltip.
    await card.locator('[data-worktree-card-hover-trigger]').hover({ modifiers: [] })
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    await expect(button).toBeVisible()
    expect(tree.read()).toEqual(tree.before)
    return `「审阅草稿」在${pinned ? '已固定区' : '普通列表'}，按钮为「${await button.getAttribute('aria-label')}」，Git 分支 ${tree.before.branch}，提交 ${tree.before.head.slice(0, 10)}。`
  }

  return {
    card,
    actions,
    pin,
    unpin,
    remove,
    time,
    title,
    editor,
    group,
    showTime,
    checkGroup
  }
}

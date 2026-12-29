import { expect } from '../../e2e/app-fixtures/workbench-app'
import type { Page } from '@playwright/test'

export async function prepareWallSections(page: Page, projects: { A: string; B: string }) {
  const ids = await page.evaluate(async (path) => {
    const store = window.__store!
    const team = store.getState().activeRepoId
    if (!team) {
      throw new Error('找不到项目 A')
    }
    const result = await window.api.repos.add({ path })
    if ('error' in result) {
      throw new Error(result.error)
    }
    await window.api.repos.update({ repoId: team, updates: { projectVisibility: 'team' } })
    await store.getState().fetchRepos({ runtimeEnvironmentId: null })
    const rows = await window.api.repos.list()
    const a = rows.find((row) => row.id === team)
    const b = rows.find((row) => row.id === result.repo.id)
    if (
      !a ||
      !b ||
      a.projectVisibility !== 'team' ||
      (b.projectVisibility ?? 'personal') !== 'personal'
    ) {
      throw new Error('未读到团队项目 A 和个人项目 B')
    }
    return { team, personal: b.id }
  }, projects.B)

  const types = page.getByRole('group', { name: '项目类型' })
  const sections = page.locator('section.wall-group')
  const team = sections.filter({ has: page.getByRole('heading', { name: /^团队项目/ }) })
  const personal = sections.filter({ has: page.getByRole('heading', { name: /^个人项目/ }) })
  async function inspect(type: '团队' | '个人' | '全部类型') {
    const option = types.getByRole('button', { name: type, exact: true })
    await expect(option).toHaveAttribute('aria-pressed', 'true')
    await expect(sections).toHaveCount(type === '全部类型' ? 2 : 1)
    for (const [section, id, name, visible] of [
      [team, ids.team, 'project-A', type !== '个人'],
      [personal, ids.personal, 'project-B', type !== '团队']
    ] as const) {
      await expect(section).toHaveCount(visible ? 1 : 0)
      if (visible) {
        await expect(section).toBeVisible()
        const card = section.locator('[data-workbench-project-id]')
        await expect(card).toHaveCount(1)
        await expect(card).toBeVisible()
        await expect(card).toHaveAttribute('data-workbench-project-id', id)
        const title = card.locator('.pcard-name')
        await expect(title).toBeVisible()
        await expect(title).toBeInViewport()
        await expect(title).toHaveText(name)
      }
    }
    return (await sections.locator('h2, .pcard-name').allInnerTexts()).join(' · ')
  }
  return {
    both: team.locator('..'),
    team,
    personal,
    async open() {
      await page.getByRole('button', { name: '项目墙', exact: true }).click()
      await expect(page.getByRole('heading', { name: /^项目墙/ })).toBeVisible()
      return inspect('全部类型')
    },
    async select(type: '团队' | '个人' | '全部类型') {
      await types.getByRole('button', { name: type, exact: true }).click()
      return inspect(type)
    }
  }
}

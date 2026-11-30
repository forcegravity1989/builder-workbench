import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import {
  expect,
  type ElectronApplication,
  type Page,
  type TestInfo
} from '@stablyai/playwright-test'

export async function verifyWallProjectGroupAdmission(
  page: Page,
  electronApp: ElectronApplication,
  seededRepoPath: string,
  info: TestInfo
): Promise<void> {
  const paths = ['direct-repo', 'move-repo', 'new-repo'].map((name) =>
    path.join(path.dirname(seededRepoPath), name)
  )
  for (const cwd of paths) {
    mkdirSync(cwd)
    execFileSync('git', ['init', '--initial-branch=main'], { cwd })
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Workbench E2E',
        '-c',
        'user.email=e2e@test.local',
        'commit',
        '--allow-empty',
        '-m',
        'seed'
      ],
      { cwd }
    )
  }
  const fixture = await page.evaluate(
    async ({ seededRepoPath, paths }) => {
      const state = window.__store!.getState()
      const seed = state.repos.find(
        (repo) => repo.path.replaceAll('\\', '/') === seededRepoPath.replaceAll('\\', '/')
      )
      const direct = await state.addRepoPath(paths[0], 'git', { runtimeEnvironmentId: null })
      const move = await state.addRepoPath(paths[1], 'git', { runtimeEnvironmentId: null })
      const target = await state.createProjectGroup('目标项目组', 'local')
      const source = await state.createProjectGroup('来源项目组', 'local')
      if (!seed || !direct || !move || !target || !source) {
        throw new Error('Could not prepare wall group admission fixture')
      }
      if (
        !(await state.moveProjectToGroup(seed, target.id)) ||
        !(await state.moveProjectToGroup(move, source.id))
      ) {
        throw new Error('Could not assign fixture group memberships')
      }
      return { directId: direct.id, moveId: move.id, targetId: target.id, sourceId: source.id }
    },
    { seededRepoPath, paths }
  )

  const wall = page.locator('[data-screen="wall"]')
  await expect(wall).toBeVisible()
  const card = wall.locator('[data-workbench-project-key]').filter({
    has: page.getByRole('button', { name: '目标项目组', exact: true })
  })
  const openPicker = async () => {
    await card.locator('[data-repo-header-action]').click()
    await page
      .getByRole('menuitem', { name: '添加代码仓库到此组', exact: true })
      .press('ArrowRight')
  }
  const membership = (repoId: string) =>
    page.evaluate(
      async (id) =>
        (await window.api.repos.list()).find((repo) => repo.id === id)?.projectGroupId ?? null,
      repoId
    )

  await openPicker()
  await page.getByRole('menuitem', { name: 'direct-repo', exact: true }).click()
  const members = page.locator('.pcard-member-list')
  await expect(members.getByRole('button', { name: 'direct-repo', exact: true })).toBeVisible()
  await expect.poll(() => membership(fixture.directId)).toBe(fixture.targetId)
  await page.keyboard.press('Escape')

  await openPicker()
  const sourceRow = page.getByRole('menuitem', { name: /move-repo.*来源项目组/ })
  await sourceRow.click()
  await expect(page.getByText('将「move-repo」从「来源项目组」移到「目标项目组」？')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.screenshot({ animations: 'disabled', path: info.outputPath('bw-wall-group-move.jpg') })
  await page.getByRole('menuitem', { name: '取消', exact: true }).click()
  await expect(sourceRow).toBeFocused()
  await expect.poll(() => membership(fixture.moveId)).toBe(fixture.sourceId)
  await sourceRow.click()
  await page.getByRole('menuitem', { name: '移入 目标项目组', exact: true }).click()
  await expect.poll(() => membership(fixture.moveId)).toBe(fixture.targetId)
  await expect(card.getByRole('button', { name: '成员', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  await expect(members.getByRole('button', { name: 'move-repo', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  await electronApp.evaluate(({ dialog }, pathToAdd) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [pathToAdd], bookmarks: [] })
  }, paths[2])
  await openPicker()
  await page.getByRole('menuitem', { name: '添加项目…', exact: true }).click()
  const admission = page.getByRole('dialog').filter({
    hasText:
      /(?:加入项目组|Add to project group) 目标项目组 · (?:本机|This Computer|This device|Local)/i
  })
  await expect(admission).toBeVisible()
  await admission.getByRole('button', { name: /Browse folder|浏览文件夹/ }).click()
  await expect(admission).toBeHidden()
  await expect(wall).toBeVisible()
  await expect(members.getByRole('button', { name: 'new-repo', exact: true })).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await window.api.repos.list()).find((repo) => repo.displayName === 'new-repo')
            ?.projectGroupId
      )
    )
    .toBe(fixture.targetId)
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('bw-wall-group-admitted.jpg')
  })
}

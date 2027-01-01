import { join } from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import type { evidence } from '../../support/evidence'
import { hostName, type Pair } from '../../support/read-only-pair'

export const remoteProject = '完全访问时选择共享主机，新建项目并核对推荐位置'

export async function checkRemoteParent(pair: Pair, proof: Awaited<ReturnType<typeof evidence>>) {
  const page = pair.guest.page
  const preview = page.getByRole('dialog').filter({ has: page.locator('#create-project-name') })
  await proof.check(
    remoteProject,
    '两端的推荐目录不同。新建项目预览使用共享主机的 projects 目录，访客的本机位置保持不变。',
    preview,
    async () => {
      const expected = join(pair.host.userDataDir, 'owner-root', 'projects')
      const local = join(pair.guest.userDataDir, 'guest-root', 'projects')
      for (const [desktop, name, parent] of [
        [pair.host, 'owner-root', expected],
        [pair.guest, 'guest-root', local]
      ] as const) {
        const workspaceDir = join(desktop.userDataDir, name, 'workspaces')
        const saved = await desktop.page.evaluate(async (workspaceDir) => {
          const state = window.__store!.getState()
          const hosts = state.settings?.hostSettingOverrides
          await state.updateSettingsOrThrow({
            hostSettingOverrides: {
              ...hosts,
              local: { ...hosts?.local, defaultWorktreeLocation: workspaceDir }
            }
          })
          return (await window.api.settings.get()).hostSettingOverrides?.local
            ?.defaultWorktreeLocation
        }, workspaceDir)
        expect(saved).toBe(workspaceDir)
        expect(
          await desktop.page.evaluate(() => window.api.repos.getDefaultCreateProjectParent())
        ).toBe(parent)
      }
      await page.locator('[data-workbench-onboard]').click()
      const add = page.getByRole('dialog', { name: /^(添加项目|Add a project)$/i })
      const picker = add.getByRole('combobox')
      await picker.click()
      await page
        .getByRole('option')
        .filter({ has: page.getByText(hostName, { exact: true }) })
        .click()
      await expect(picker).toContainText(hostName)
      await add.getByRole('button', { name: /创建新项目|新建项目|Create new project/i }).click()
      await preview.locator('#create-project-name').fill('remote-demo')
      await expect(preview.locator('p[title]')).toHaveAttribute(
        'title',
        join(expected, 'remote-demo')
      )
      expect(await page.evaluate(() => window.api.repos.getDefaultCreateProjectParent())).toBe(
        local
      )
      const hostLocation = await pair.host.page.evaluate(
        async () =>
          (await window.api.settings.get()).hostSettingOverrides?.local?.defaultWorktreeLocation
      )
      expect(hostLocation).toBe(join(pair.host.userDataDir, 'owner-root', 'workspaces'))
      expect(
        await pair.host.page.evaluate(() => window.api.repos.getDefaultCreateProjectParent())
      ).toBe(expected)
      return '预览为共享主机的 owner-root/projects/remote-demo，访客仍推荐 guest-root/projects。共享主机目录未变，未提交创建。'
    },
    ['M003/project/remote']
  )
  await page.keyboard.press('Escape')
  await expect(preview).toBeHidden()
  const add = page.getByRole('dialog', { name: /^(添加项目|Add a project)$/i })
  if (await add.isVisible()) {
    await page.keyboard.press('Escape')
    await expect(add).toBeHidden()
  }
}

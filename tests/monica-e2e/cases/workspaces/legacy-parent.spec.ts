import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { projectTest as test } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'
import { notes } from '../../support/version-projects'

const create = '保留旧版工作区预设，填写新项目名'
const clone = '取消创建并选择从 URL 克隆'
test(
  'M025-02 · 保留旧版 Builders-Workbench 预设时，新建与克隆仍推荐同级 projects',
  notes(
    'M025',
    { 'parent/legacy': [create, clone] },
    '对照旧预设下新建和克隆两个入口。',
    'Windows 本机隔离配置保存旧版工作区路径，无本机覆盖。',
    '核对目录建议，不在预设位置创建或克隆，远端墙卡另验。'
  ),
  async ({ workbenchPage: page }, info) => {
    await handleStatusNotice(page)
    const workspaceDir = 'D:/Builders-Workbench/workspaces'
    const parent = path.win32.join(workspaceDir, '..', 'projects')
    await page.evaluate(
      (workspaceDir) => window.__store!.getState().updateSettingsOrThrow({ workspaceDir }),
      workspaceDir
    )
    expect(await page.evaluate(async () => (await window.api.settings.get()).workspaceDir)).toBe(
      workspaceDir
    )
    await page.getByRole('button', { name: '项目墙', exact: true }).click()
    const open = page.locator('[data-workbench-onboard]')
    const add = page.getByRole('dialog', { name: /^(添加项目|Add a project)$/i })
    const preview = page.getByRole('dialog').filter({ has: page.locator('#create-project-name') })
    const field = page.getByRole('textbox', { name: /^(父文件夹|Parent folder)$/i })
    const proof = await evidence(page, info)
    const points = ['M025/parent/legacy']
    try {
      await proof.check(
        create,
        '项目将在旧版 projects 文件夹中创建。',
        preview,
        async () => {
          await open.click()
          await add.getByRole('button', { name: /创建新项目|新建项目|Create new project/i }).click()
          await preview.locator('#create-project-name').fill('preview-repo')
          const read = async () =>
            path.win32.normalize((await preview.locator('p[title]').getAttribute('title')) ?? '')
          await expect.poll(read).toBe(path.win32.join(parent, 'preview-repo'))
          return await read()
        },
        points
      )
      await proof.check(
        clone,
        '克隆父目录同样保留旧版 projects。',
        field,
        async () => {
          await page.keyboard.press('Escape')
          await expect(preview).toBeHidden()
          if (!(await add.isVisible())) {
            await open.click()
          }
          await add.getByRole('button', { name: /从 URL 克隆|Clone from URL/i }).click()
          await expect.poll(async () => path.win32.normalize(await field.inputValue())).toBe(parent)
          return await field.inputValue()
        },
        points
      )
    } finally {
      await proof.close()
    }
  }
)

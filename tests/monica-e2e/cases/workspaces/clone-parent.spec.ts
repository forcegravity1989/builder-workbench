import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { projectTest } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'
import { notes } from '../../support/version-projects'

const create = '从项目墙打开创建新项目，填写项目名'
const clone = '返回添加项目，打开从 URL 克隆'
const clear = '清空父文件夹，再修改仓库地址'

projectTest(
  'M025-01 · 工作区目录以 workspaces 结尾时，新建和克隆都推荐同级 projects，清空后不回填',
  notes(
    'M025',
    { 'parent/url': [create, clone], 'edit/clear': [clone, clear] },
    '对照新建项目预览和本机链接克隆的父文件夹，再清空并修改地址。',
    '隔离配置的工作区目录为临时目录下的 team/workspaces。项目墙已有一个本机项目。',
    '只验自定义 workspaces 路径和清空行为，未提交克隆，未验实际落盘、其他预设、主机覆盖或远端墙卡。',
    false,
    { M003: { 'project/sibling': create } }
  ),
  async ({ workbenchPage: page, projects }, info) => {
    await handleStatusNotice(page)
    const root = path.join(path.dirname(projects.A), 'team')
    const workspaceDir = path.join(root, 'workspaces')
    const parent = path.join(root, 'projects')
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
    const url = page.getByPlaceholder('https://github.com/user/repo.git')
    const dialog = page.getByRole('dialog').filter({ has: url })
    const field = dialog.getByRole('textbox', { name: /^(父文件夹|Parent folder)$/i })
    const submit = dialog.getByRole('button', { name: /^(克隆|Clone)$/i })
    const proof = await evidence(page, info)
    try {
      await proof.check(
        create,
        '新建项目预览位于 team/projects 下。',
        preview,
        async () => {
          await open.click()
          await add.getByRole('button', { name: /创建新项目|新建项目|Create new project/i }).click()
          await preview.locator('#create-project-name').fill('preview-repo')
          await expect
            .poll(async () =>
              path.normalize((await preview.locator('p[title]').getAttribute('title')) ?? '')
            )
            .toBe(path.join(parent, 'preview-repo'))
          return '预览路径为 team/projects/preview-repo。'
        },
        ['M025/parent/url', 'M003/project/sibling']
      )
      await proof.check(
        clone,
        '父文件夹同为 team/projects，填写地址后可克隆。',
        dialog,
        async () => {
          await page.keyboard.press('Escape')
          await expect(preview).toBeHidden()
          if (!(await add.isVisible())) {
            await open.click()
          }
          await add.getByRole('button', { name: /从 URL 克隆|Clone from URL/i }).click()
          await expect.poll(async () => path.normalize(await field.inputValue())).toBe(parent)
          await url.fill('https://example.invalid/team/preview-repo.git')
          await expect(submit).toBeEnabled()
          return '克隆父文件夹为 team/projects，克隆按钮可用。'
        },
        ['M025/parent/url', 'M025/edit/clear']
      )
      await proof.check(
        clear,
        '父文件夹保持为空，克隆按钮不可用。',
        dialog,
        async () => {
          await field.clear()
          await expect(submit).toBeDisabled()
          await url.fill('https://example.invalid/team/changed.git')
          await url.press('Tab')
          await expect(url).toHaveValue('https://example.invalid/team/changed.git')
          await expect(field).toHaveValue('')
          await expect(submit).toBeDisabled()
          return '地址已变更，父文件夹仍为空，克隆按钮禁用。'
        },
        ['M025/edit/clear']
      )
    } finally {
      await proof.close()
    }
  }
)

import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { projectTest } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'
import { notes } from '../../support/version-projects'

const create = '从项目墙打开创建新项目，填写项目名'
const clone = '返回添加项目，打开从 URL 克隆'
const customParent = ['使用自定义目录 code，查看新建项目的位置', '返回并查看自定义目录下的克隆位置']
const localParent = [
  '本机单独指定 desktop-only，查看新建项目的位置',
  '再查看本机单独指定的克隆位置'
]
const clear = '清空父文件夹，再修改仓库地址'

projectTest(
  'M025-01 · 新建和克隆推荐同一位置，本机单独指定目录时优先使用',
  notes(
    'M025',
    {
      'parent/url': [create, clone],
      'parent/override': [...customParent, ...localParent],
      'edit/clear': [clone, clear]
    },
    '清空克隆位置后，依次切换自定义目录和本机目录，对照新建项目和克隆位置。',
    '项目墙已有本机项目。隔离配置从 team/workspaces 改为自定义 code，最后给本机单独指定 desktop-only。',
    '按不同目录配置核对新建预览、克隆推荐和手动清空。未提交克隆，未验真实落盘、修改设置的界面或远端墙卡。',
    false,
    {
      M003: {
        'project/sibling': create,
        'project/custom': customParent[0],
        'project/override': localParent[0]
      }
    }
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
    const openPreview = async (parent: string) => {
      await open.click()
      await add.getByRole('button', { name: /创建新项目|新建项目|Create new project/i }).click()
      await preview.locator('#create-project-name').fill('preview-repo')
      await expect
        .poll(async () =>
          path.normalize((await preview.locator('p[title]').getAttribute('title')) ?? '')
        )
        .toBe(path.join(parent, 'preview-repo'))
    }
    const openClone = async (parent: string) => {
      await page.keyboard.press('Escape')
      await expect(preview).toBeHidden()
      if (!(await add.isVisible())) {
        await open.click()
      }
      await add.getByRole('button', { name: /从 URL 克隆|Clone from URL/i }).click()
      await expect.poll(async () => path.normalize(await field.inputValue())).toBe(parent)
    }
    const proof = await evidence(page, info)
    try {
      await proof.check(
        create,
        '新建项目预览位于 team/projects 下。',
        preview,
        async () => {
          await openPreview(parent)
          return '预览路径为 team/projects/preview-repo。'
        },
        ['M025/parent/url', 'M003/project/sibling']
      )
      await proof.check(
        clone,
        '父文件夹同为 team/projects，填写地址后可克隆。',
        dialog,
        async () => {
          await openClone(parent)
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
      const custom = path.join(root, 'code')
      const local = path.join(root, 'desktop-only')
      for (const { folder, step, key } of [
        { folder: custom, step: customParent, key: 'custom' },
        { folder: local, step: localParent, key: 'override' }
      ]) {
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        if (await add.isVisible()) {
          await page.keyboard.press('Escape')
          await expect(add).toBeHidden()
        }
        const saved = await page.evaluate(
          async ({ custom, override }) => {
            const state = window.__store!.getState()
            const hosts = state.settings?.hostSettingOverrides
            await state.updateSettingsOrThrow({
              workspaceDir: custom,
              ...(override
                ? {
                    hostSettingOverrides: {
                      ...hosts,
                      local: { ...hosts?.local, defaultWorktreeLocation: override }
                    }
                  }
                : {})
            })
            const settings = await window.api.settings.get()
            return {
              custom: settings.workspaceDir,
              override: settings.hostSettingOverrides?.local?.defaultWorktreeLocation ?? null
            }
          },
          { custom, override: key === 'override' ? local : null }
        )
        expect(saved).toEqual({ custom, override: key === 'override' ? local : null })
        const expected = path.basename(folder)
        await proof.check(
          step[0],
          `新建项目的预览位置是 ${expected}/preview-repo。`,
          preview,
          async () => {
            await openPreview(folder)
            return `将新建到 ${expected}/preview-repo。`
          },
          ['M025/parent/override', `M003/project/${key}`]
        )
        await proof.check(
          step[1],
          `克隆父文件夹同样为 ${expected}，不沿用上次输入。`,
          dialog,
          async () => {
            await openClone(folder)
            return `克隆父文件夹是 ${expected}，与新建项目的父目录一致。`
          },
          ['M025/parent/override']
        )
      }
    } finally {
      await proof.close()
    }
  }
)

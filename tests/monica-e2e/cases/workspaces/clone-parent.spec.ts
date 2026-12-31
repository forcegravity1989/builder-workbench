import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { projectTest } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'
import { git, notes } from '../../support/version-projects'

const create = '从项目墙打开创建新项目，填写项目名'
const clone = '返回添加项目，打开从 URL 克隆'
const customParent = ['使用自定义目录 code，查看新建项目的位置', '返回并查看自定义目录下的克隆位置']
const localParent = [
  '本机单独指定 desktop-only，查看新建项目的位置',
  '再查看本机单独指定的克隆位置'
]
const clear = '清空父文件夹，再修改仓库地址'
const change = '把父文件夹改为 chosen，克隆本机临时仓库 project-B 后返回项目墙'
const enter = '在项目墙点击刚克隆的 project-B'

projectTest(
  'M025-01 · 新建和克隆推荐同一位置，修改目录后从新位置打开项目',
  notes(
    'M025',
    {
      'parent/url': [create, clone],
      'parent/override': [...customParent, ...localParent],
      'edit/clear': [clone, clear],
      'edit/change': [change, enter]
    },
    '清空克隆位置后，依次切换自定义目录和本机目录，对照新建与克隆推荐，再改到另一目录完成克隆。',
    '项目墙已有本机项目。隔离配置从 team/workspaces 改为自定义 code，最后给本机单独指定 desktop-only。',
    '按不同目录配置核对新建预览、克隆推荐和手动清空。从隔离的本机 Git 仓库克隆并读回提交和工作树路径，未连接外部服务或验证远端墙卡。',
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
      const chosen = path.join(root, 'chosen')
      const target = path.join(chosen, 'project-B')
      mkdirSync(chosen, { recursive: true })
      // Both temporary projects may share their empty seed commit.
      git(projects.B, 'commit', '--allow-empty', '-m', 'Only in project-B')
      const head = git(projects.B, 'rev-parse', 'HEAD')
      const active = page.locator(
        '[data-worktree-sidebar-container] [role="option"][data-worktree-id][aria-current="page"]'
      )
      async function verifyMain() {
        await expect(active).toBeVisible()
        await expect
          .poll(async () => {
            const folder = await active.evaluate((node) => {
              const state = window.__store!.getState()
              const repo = state.repos.find((r) => r.id === state.activeRepoId)
              const tree =
                repo && state.worktreesByRepo[repo.id]?.find((w) => w.id === state.activeWorktreeId)
              return tree?.isMainWorktree &&
                (tree.hostId ?? 'local') === 'local' &&
                tree.id === node.getAttribute('data-worktree-id')
                ? tree.path
                : null
            })
            return folder ? path.relative(target, folder) : null
          })
          .toBe('')
      }
      const card = page.locator('[data-workbench-project-id]').filter({
        has: page.locator('button.pcard-name', { hasText: /^project-B$/ })
      })
      await proof.check(
        change,
        '自动进入本机主工作树，返回项目墙后出现新卡片。仓库保存在刚填的 chosen 下，本机推荐位置没有多出副本。',
        card,
        async () => {
          await url.fill(pathToFileURL(projects.B).href)
          await field.fill(chosen)
          await field.press('Tab')
          await expect(field).toHaveValue(chosen)
          await expect(submit).toBeEnabled()
          await submit.click()
          await expect(dialog).toBeHidden({ timeout: 30000 })
          await verifyMain()
          await page.getByRole('button', { name: '项目墙', exact: true }).click()
          await expect(card).toBeVisible()
          expect(existsSync(path.join(target, '.git'))).toBe(true)
          expect(git(target, 'rev-parse', 'HEAD')).toBe(head)
          expect(existsSync(path.join(local, 'project-B'))).toBe(false)
          const id = await card.getAttribute('data-workbench-project-id')
          const saved = await page.evaluate(
            async (id) => (await window.api.repos.list()).find((repo) => repo.id === id)?.path,
            id
          )
          expect(saved ? path.relative(target, saved) : null).toBe('')
          return '自动进入的主工作树、项目墙和磁盘均指向 chosen/project-B，最新提交与源仓一致。'
        },
        ['M025/edit/change']
      )
      await proof.check(
        enter,
        '左栏选中刚刚克隆的项目，当前工作树来自 chosen 下的本机仓库。',
        active,
        async () => {
          await card.locator('button.pcard-name').click()
          await expect(card).toBeHidden()
          await verifyMain()
          return '从项目墙打开了 chosen/project-B 的主工作树。'
        },
        ['M025/edit/change']
      )
    } finally {
      await proof.close()
    }
  }
)

import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { git } from '../../support/version-projects'

const origin = 'http://127.0.0.1:1/team/project-B.git'
const create = '在项目墙选择本机新建项目，查看预览目录'
const clone = '从添加项目选择本机从 URL 克隆'
const card = '从协作机的项目 B 卡片打开代码仓操作，选择克隆到本机'

async function prepareProject(page: Page, repo: string, workspaceDir: string) {
  return page.evaluate(
    async ({ repo, workspaceDir }) => {
      const result = await window.api.repos.add({ path: repo })
      if ('error' in result) {
        throw new Error('临时仓库登记失败')
      }
      await window.api.repos.update({
        repoId: result.repo.id,
        updates: { projectVisibility: 'team' }
      })
      await window.__store!.getState().updateSettingsOrThrow({ workspaceDir })
      const settings = await window.api.settings.get()
      const saved = (await window.api.repos.list()).find((row) => row.id === result.repo.id)
      if (
        settings.workspaceDir !== workspaceDir ||
        settings.hostSettingOverrides?.local?.defaultWorktreeLocation ||
        saved?.projectVisibility !== 'team'
      ) {
        throw new Error('需使用独立工作区目录且没有本机覆盖的团队项目')
      }
      return { id: saved.id, name: saved.displayName }
    },
    { repo, workspaceDir }
  )
}

test.use({ trace: 'off' })
test(
  'M025-03 · 从协作机卡片克隆到本机，推荐位置与本机新建和链接克隆一致',
  {
    annotation: [
      ...pointNotes('M025', { 'parent/card': [create, clone, card] }),
      { type: '场景', description: '在本机对照三个入口，协作机使用另一工作区目录。' },
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          '回环配对的两端分别使用 T/workspaces 和 R/workspaces，无本机覆盖。项目 B 只在协作机登记。'
      },
      {
        type: '范围',
        description: '只验推荐位置和墙卡预填的来源地址。取消弹窗，不提交克隆，不验物理双机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const page = pair.guest.page
    const host = pair.host.page
    const root = path.dirname(projects.A)
    const parent = path.join(root, 'T', 'projects')
    git(projects.B, 'remote', 'add', 'origin', origin)
    const local = await prepareProject(page, projects.A, path.join(root, 'T', 'workspaces'))
    const remote = await prepareProject(host, projects.B, path.join(root, 'R', 'workspaces'))
    await selectMain(host, remote.name, null)
    const connection = await fullDesktopPair(pair, '资料协作机')
    try {
      const environment = await connection.connect(false)
      await selectMain(page, remote.name, environment)
      await selectMain(page, local.name, null)
      await page.getByRole('button', { name: '项目墙', exact: true }).click()
      const project = page.locator(`[data-workbench-project-id="${remote.id}"]`)
      await expect(project).toContainText(remote.name)
      const open = page.locator('[data-workbench-onboard]')
      const add = page.getByRole('dialog', { name: /^(添加项目|Add a project)$/i })
      const preview = page.getByRole('dialog').filter({ has: page.locator('#create-project-name') })
      const url = page.getByPlaceholder('https://github.com/user/repo.git')
      const dialog = page.getByRole('dialog').filter({ has: url })
      const field = dialog.getByRole('textbox', { name: /^(父文件夹|Parent folder)$/i })
      const chooseLocal = async () => {
        await open.click()
        const selector = add.getByRole('combobox')
        await selector.click()
        const label = /^(本地 Windows|此计算机|本机|此电脑|Local Windows|This computer)$/i
        await page
          .getByRole('option')
          .filter({ has: page.getByText(label) })
          .click()
        await expect(selector.getByText(label)).toBeVisible()
      }
      const cancel = async (target: typeof dialog) => {
        await page.keyboard.press('Escape')
        await expect(target).toBeHidden()
        if (await add.isVisible()) {
          await page.keyboard.press('Escape')
        }
        await expect(add).toBeHidden()
      }
      const readParent = async () => {
        const read = async () => path.normalize(await field.inputValue())
        await expect.poll(read).toBe(parent)
        return path.relative(root, await read())
      }
      const points = ['M025/parent/card']
      const proof = await evidence(page, info)
      try {
        await proof.check(
          create,
          '新项目预览位于 T/projects。',
          preview,
          async () => {
            await chooseLocal()
            await add
              .getByRole('button', { name: /创建新项目|新建项目|Create new project/i })
              .click()
            await preview.locator('#create-project-name').fill('preview-repo')
            const read = async () =>
              path.normalize((await preview.locator('p[title]').getAttribute('title')) ?? '')
            await expect.poll(read).toBe(path.join(parent, 'preview-repo'))
            return `新项目预览为 ${path.relative(root, await read())}。`
          },
          points
        )
        await cancel(preview)
        await proof.check(
          clone,
          '链接克隆父文件夹为 T/projects。',
          dialog,
          async () => {
            await chooseLocal()
            await add.getByRole('button', { name: /从 URL 克隆|Clone from URL/i }).click()
            await expect(url).toHaveValue('')
            return `链接克隆父文件夹为 ${await readParent()}。`
          },
          points
        )
        await cancel(dialog)
        await proof.check(
          card,
          '弹窗指向本机，地址来自协作机的项目 B，父文件夹仍是 T/projects。',
          dialog,
          async () => {
            await project.getByRole('button', { name: '代码仓操作' }).click()
            await page.getByRole('menuitem', { name: '克隆到本机' }).click()
            await expect(dialog).toHaveAccessibleName(/^(克隆到本机|Clone to this computer)$/i)
            await expect(url).toHaveValue(origin)
            return `已预填项目 B 的仓库地址，克隆到本机的父文件夹为 ${await readParent()}。`
          },
          points
        )
        await cancel(dialog)
      } finally {
        await proof.close()
      }
    } finally {
      await connection.revoke()
    }
  }
)

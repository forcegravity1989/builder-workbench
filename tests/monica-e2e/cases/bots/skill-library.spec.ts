import { homedir, tmpdir } from 'node:os'
import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { assertElectronResolvedIsolatedHome } from '../../../e2e/desktop/electron-fixtures/electron-home-isolation'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { handleStatusNotice } from '../../support/status-notice'

const library = '在设置侧栏点击「技能」，刷新后搜索 document-tidy'
const header = '查看技能页顶部的安装与分享操作'
const actions = '打开文档整理技能右侧的操作菜单'
const details = '点击「查看详情」，核对文档整理技能的操作'
const skill = 'document-tidy'
const description = '整理文档中的章节标题'
const share = /分享技能|Share skills?/i

test(
  'M138-01 · 从设置打开技能库，页头、技能菜单和详情都没有分享技能入口',
  {
    annotation: [
      ...pointNotes('M138', {
        'entry/library': library,
        'entry/skill': [header, actions, details]
      }),
      { type: '场景', description: '查找本机安装的技能，核对可用操作。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '设置已打开，本机已安装文档整理技能 document-tidy。' },
      { type: '范围', description: '只看桌面技能库，不安装链接、不管理旧分享。' }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    await handleStatusNotice(page)
    // The fixture removes this entire profile after Electron and its daemons exit.
    const { home, profile } = await electronApp.evaluate(({ app }) => ({
      home: app.getPath('home'),
      profile: process.env.ORCA_E2E_USER_DATA_DIR
    }))
    if (
      !profile ||
      !basename(profile).startsWith('workbench-e2e-userdata-') ||
      relative(await realpath(tmpdir()), dirname(await realpath(profile))) !== ''
    ) {
      throw new Error('未确认独立的工作台测试目录')
    }
    assertElectronResolvedIsolatedHome(home, {
      isolatedHome: join(await realpath(profile), 'home'),
      realHome: homedir()
    })
    let directory = home
    for (const part of ['.agents', 'skills', skill]) {
      directory = join(directory, part)
      await mkdir(directory, { recursive: true })
      if (relative(home, await realpath(directory)) !== relative(home, directory)) {
        throw new Error('技能目录不能重定向到其他位置')
      }
    }
    await writeFile(
      join(directory, 'SKILL.md'),
      `---\nname: ${skill}\ndescription: ${description}\n---\n\n整理当前文档。\n`,
      { flag: 'wx' }
    )
    await page.evaluate(() => window.__store!.getState().openSettingsPage())
    const sidebar = page.locator('[data-settings-sidebar]')
    const row = page.locator('[data-skill-row]').filter({ hasText: description })
    const title = row.locator('[data-skill-name]')
    const bar = page.locator('[data-rail-page-header]').filter({
      has: page.getByRole('heading', { name: /^(技能|Skills)$/i })
    })
    const menu = page.getByRole('menu')
    const view = menu.getByRole('menuitem', { name: /^(查看详情|View details)$/i })
    const dialog = page.getByRole('dialog', { name: skill })
    const proof = await evidence(page, info)
    try {
      await proof.check(
        library,
        '技能库打开，能搜索技能，列表显示 document-tidy 和对应说明。',
        row,
        async () => {
          await sidebar.getByText(/^(技能|Skills)$/i).click()
          const refresh = bar.getByRole('button', { name: /^(刷新|Refresh)$/i })
          await refresh.click({ timeout: 15000 })
          await expect(refresh).toBeEnabled({ timeout: 15000 })
          await page.getByLabel(/^(搜索技能|Search skills)$/i).fill(skill)
          await expect(title).toHaveText(skill, { timeout: 15000 })
          await expect(title).toBeVisible()
          await expect(row.getByText(description, { exact: true })).toBeVisible()
          return `技能库显示「${await title.innerText()}」，说明为「${description}」。`
        },
        ['M138/entry/library']
      )
      await proof.check(
        header,
        '保留「从链接安装」，没有「分享技能」。',
        bar,
        async () => {
          const install = bar.getByRole('button', { name: /^(从链接安装|Install from link)$/i })
          await expect(install).toBeVisible()
          await expect(bar.getByRole('button', { name: share })).toHaveCount(0)
          return `可见「${await install.getAttribute('aria-label')}」，无分享按钮。`
        },
        ['M138/entry/skill']
      )
      await proof.check(
        actions,
        '菜单提供「查看详情」，没有「分享技能」。',
        menu,
        async () => {
          await row.hover()
          await row
            .getByRole('button', { name: /document-tidy 的操作|Actions for document-tidy/i })
            .click()
          await expect(view).toBeVisible()
          await expect(menu.getByRole('menuitem', { name: share })).toHaveCount(0)
          return `可见「${await view.innerText()}」，无分享菜单项。`
        },
        ['M138/entry/skill']
      )
      await proof.check(
        details,
        '详情属于 document-tidy，提供「显示文件」，没有「分享技能」。',
        dialog,
        async () => {
          await view.click()
          await expect(dialog.getByText(description, { exact: true })).toBeVisible()
          const reveal = dialog.getByRole('button', { name: /^(显示文件|Reveal file)$/i })
          await expect(reveal).toBeVisible()
          await expect(dialog.getByRole('button', { name: share })).toHaveCount(0)
          return `「${await dialog.getByRole('heading').innerText()}」可见「${await reveal.innerText()}」，无分享按钮。`
        },
        ['M138/entry/skill']
      )
    } finally {
      await proof.close()
    }
  }
)

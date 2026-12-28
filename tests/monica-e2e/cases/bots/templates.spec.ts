import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

async function templates(page: Page) {
  await ensureTerminalVisible(page)
  await page.evaluate(() => window.__store!.getState().openModal('bot-templates', {}))
  const search = page.getByLabel(/^(搜索模板|Search templates)$/i)
  await expect(search).toBeVisible()
  return {
    search,
    use: page.getByRole('button', { name: /^(使用模板|Use template)/i }),
    form: page.getByRole('dialog', { name: /^(新建 bot|New bot)$/i })
  }
}

test(
  'M126-01 · 从 WeLink 项目助手模板选择本机项目，凭据可稍后填写',
  {
    annotation: [
      ...pointNotes('M126', {
        'project/pick': '在绑定项目中选择本机项目',
        'project/pair': ['查看空白凭据', '只填写助手编号', '清空编号后只填写密钥']
      }),
      { type: '场景', description: '从模板库选择项目助手，查看可选凭据和项目绑定。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '临时项目已登记，表单里只输入无效占位文字。' },
      { type: '范围', description: '只验新建表单。未提交、保存、连接、收发消息或重启。' }
    ]
  },
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    const ui = await templates(page)
    const repo = await page.evaluate((path) => {
      const norm = (s: string) => s.replaceAll('\\', '/').toLowerCase()
      const r = window.__store!.getState().repos.find((x) => norm(x.path) === norm(path))
      if (!r) {
        throw new Error('临时项目未登记')
      }
      return { name: r.displayName, path: r.path }
    }, seededRepoPath)
    await ui.search.fill('WeLink')
    await page.getByRole('option', { name: /WeLink 项目助手|WeLink project bot/i }).click()
    await ui.use.click()
    const ak = ui.form.getByLabel('AK', { exact: true })
    const sk = ui.form.getByLabel('SK', { exact: true })
    const project = ui.form.getByRole('combobox', { name: /^(绑定项目|Project)$/i })
    const proof = await evidence(page, info)
    try {
      await proof.check(
        '查看空白凭据',
        'AK 和 SK 均为空且可不填，SK 隐藏输入。',
        ak,
        async () => {
          for (const field of [ak, sk]) {
            await expect(field).toHaveValue('')
            await expect(field).toHaveJSProperty('required', false)
          }
          await expect(sk).toHaveAttribute('type', 'password')
          return 'AK 和 SK 均为空、非必填，SK 为密码输入框。'
        },
        ['M126/project/pair']
      )
      await proof.check(
        '只填写助手编号',
        '空白 SK 需要补齐。',
        sk,
        async () => {
          await ak.fill('example')
          await expect(sk).toHaveJSProperty('required', true)
          expect(await sk.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true)
          return '只填写 AK 时，SK 缺失。'
        },
        ['M126/project/pair']
      )
      await proof.check(
        '清空编号后只填写密钥',
        '空白 AK 需要补齐。',
        ak,
        async () => {
          await ak.clear()
          await sk.fill('example')
          await expect(ak).toHaveJSProperty('required', true)
          expect(await ak.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true)
          return '只填写 SK 时，AK 缺失。'
        },
        ['M126/project/pair']
      )
      await sk.clear()
      await proof.check(
        '在绑定项目中选择本机项目',
        '项目名称和路径与临时项目一致。',
        project,
        async () => {
          await project.click()
          await page.getByRole('option', { name: repo.name, exact: true }).click()
          await expect(project).toHaveText(repo.name)
          await expect(ui.form.getByText(repo.path, { exact: true })).toBeVisible()
          return `当前项目为 ${await project.innerText()}，路径与临时项目一致。`
        },
        ['M126/project/pick']
      )
    } finally {
      await proof.close()
    }
  }
)

test(
  'M127-01 · 搜索 CodeHub 找到 PR 和 MR 评审模板，新建时默认选中评审技能',
  {
    annotation: [
      ...pointNotes('M127', {
        'template/catalog': '搜索 CodeHub 并选择评审模板',
        'template/skill': '使用模板并展开技能'
      }),
      { type: '场景', description: '从模板库搜索评审模板，核对说明和新建表单。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '本机支持 Bot 模板和随附技能。' },
      {
        type: '范围',
        description: '只验模板详情与默认选择。未创建 Bot、调用模型、访问仓库或发表评论。'
      }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    const ui = await templates(page)
    const name = /PR \/ MR 评审|PR and MR review/i
    const detail = page.getByRole('region', { name })
    const skill = ui.form.getByRole('switch', { name: /workbench-pr-review/i })
    const proof = await evidence(page, info)
    try {
      await proof.check(
        '搜索 CodeHub 并选择评审模板',
        '说明列出 GitHub 和 CodeHub，首次对话介绍聊天提及和工作区移交。',
        detail,
        async () => {
          const other = page.getByRole('option', { name: /WeLink 项目助手|WeLink project bot/i })
          await expect(other).toBeVisible()
          await ui.search.fill('CodeHub')
          await expect(other).toBeHidden()
          const row = page.getByRole('option', { name })
          await expect(row).toContainText(/GitHub.*CodeHub/)
          const summary = await row.innerText()
          await row.click()
          await expect(detail).toContainText(/@.*(交给 bot|Hand to bot)/i)
          await expect(detail).toContainText('workbench-pr-review')
          await expect(detail.getByText(/由 Monica 提供|by Monica/i)).toBeVisible()
          return `${summary}，${await detail.getByText(/@.*(交给 bot|Hand to bot)/i).innerText()}`
        },
        ['M127/template/catalog']
      )
      await proof.check(
        '使用模板并展开技能',
        '新建表单默认勾选 workbench-pr-review。',
        skill,
        async () => {
          await ui.use.click()
          await ui.form.getByRole('button', { name: /^1\s*(个)?\s*(技能|skill)$/i }).click()
          await expect(skill).toBeChecked()
          return `${await skill.getAttribute('aria-label')}，已勾选。`
        },
        ['M127/template/skill']
      )
    } finally {
      await proof.close()
    }
  }
)

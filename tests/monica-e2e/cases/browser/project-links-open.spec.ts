import { readFileSync } from 'node:fs'
import path from 'node:path'
import { QuickLinksDocumentSchema } from '../../../../src/shared/workbench/quick-links'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, placement } from '../../support/browser-placement'
import { pointNotes } from '../../support/point-notes'
import { evidence } from '../../support/evidence'

const partial = 'M147/manage/partial'
const internal = 'M147/open/internal'
test(
  'M147-03 · 删除两条常用链接中的一条，重开列表仍能打开保留的手册',
  {
    annotation: [
      ...pointNotes('M147', {
        'manage/partial': ['查看两条链接', '删除旧版手册并重开列表'],
        'open/internal': ['删除旧版手册并重开列表', '点击保留的项目手册']
      }),
      {
        type: '场景',
        description: '在项目中删除旧版手册，核对保留项身份、地址和计数，再从常用链接打开正文。'
      },
      {
        type: '前提',
        description: '隔离项目已保存项目手册和旧版手册，两条网址不同，项目手册指向本机计数网页。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '范围',
        description: '仅验同一项目内删除一条后打开另一条。系统浏览器、剪贴板和重启另验。'
      }
    ]
  },
  async ({ workbenchPage: page, projects, manual }, info) => {
    const browser = await placement(page, 'current', manual.url)
    const panel = browser.panel
    const rows = panel.locator('[role="button"]')
    const trigger = page.getByRole('button', { name: /^(Quick Links|常用链接)[,，]/ })
    const old = panel.getByText('旧版手册', { exact: true })
    const saved = () =>
      QuickLinksDocumentSchema.parse(
        JSON.parse(readFileSync(path.join(projects.A, '.bw', 'quick-links.json'), 'utf8'))
      ).links
    const proof = await evidence(page, info)
    try {
      await browser.prepare()
      await panel.getByRole('button', { name: /^(Add|添加|新增)$/ }).click()
      await panel.getByPlaceholder(/^(Name|名称)$/).fill('旧版手册')
      await panel.getByPlaceholder('https://example.com').fill(`${manual.url}-old`)
      await panel.getByRole('button', { name: /^(Save|保存)$/ }).click()
      let id: string
      await proof.check(
        '查看两条链接',
        '手册各有一条，计数为 2，两个保存地址不同。',
        panel,
        async () => {
          await expect(rows).toHaveCount(2)
          await expect(trigger).toHaveAttribute('aria-label', /[,，]\s*2$/)
          await expect(old).toBeVisible()
          await expect(panel.getByText('项目手册', { exact: true })).toBeVisible()
          await expect.poll(saved).toHaveLength(2)
          const entries = saved()
          const kept = entries.find((e) => e.name === '项目手册')!
          const removed = entries.find((e) => e.name === '旧版手册')!
          expect(kept.url).toBe(manual.url)
          expect(removed.url).toBe(`${manual.url}-old`)
          expect(kept.id).not.toBe(removed.id)
          id = kept.id
          return '列表和文件均含两条链接，记录编号与地址各不相同。'
        },
        [partial]
      )
      await proof.check(
        '删除旧版手册并重开列表',
        '计数为 1，文件和列表只保留原项目手册。',
        panel,
        async () => {
          const remove = rows
            .filter({ has: page.getByText('旧版手册', { exact: true }) })
            .getByRole('button', { name: /^(Delete|删除)$/ })
          await remove.focus()
          await remove.click()
          await expect(old).toHaveCount(0)
          await trigger.click()
          await expect(panel).toBeHidden()
          await trigger.click()
          await expect(rows).toHaveCount(1)
          await expect(trigger).toHaveAttribute('aria-label', /[,，]\s*1$/)
          await expect.poll(saved).toEqual([{ id, name: '项目手册', url: manual.url }])
          await expect(panel.getByText('项目手册', { exact: true })).toBeVisible()
          await expect(
            panel.getByText(manual.url.slice('http://'.length), { exact: true })
          ).toBeVisible()
          return '重开后只有项目手册，原编号和完整地址未变，计数 1。'
        },
        [partial, internal]
      )
      await proof.check(
        '点击保留的项目手册',
        '内置网页地址等于保留的完整网址，正文与该手册一致。',
        browser.web,
        () => browser.open(manual.heading),
        [internal]
      )
    } finally {
      await proof.close()
    }
  }
)

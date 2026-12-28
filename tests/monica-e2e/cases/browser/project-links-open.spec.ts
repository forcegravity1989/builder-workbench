import { checkLinkRows, savedProjectLinks } from '../../support/project-links'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, placement } from '../../support/browser-placement'
import { pointNotes } from '../../support/point-notes'
import { evidence } from '../../support/evidence'

const partial = 'M147/manage/partial'
const internal = 'M147/open/internal'
test(
  'M147-03 · 删除两条自定义常用链接中的一条，重开列表仍能打开保留的手册',
  {
    annotation: [
      ...pointNotes('M147', {
        'manage/partial': ['查看两条自定义链接', '删除旧版手册并重开列表'],
        'open/internal': ['删除旧版手册并重开列表', '点击保留的项目手册']
      }),
      {
        type: '场景',
        description: '在项目中删除旧版手册，核对保留项身份、地址和计数，再从常用链接打开正文。'
      },
      {
        type: '前提',
        description:
          '未登录 W3，隔离项目有两条默认链接，另存项目手册和旧版手册，两条网址不同，项目手册指向本机计数网页。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '范围',
        description: '仅验同一项目内删除一条后打开另一条。系统浏览器、剪贴板和重启另验。'
      }
    ]
  },
  async ({ workbenchPage: page, projects, manual, electronApp }, info) => {
    const read = await savedProjectLinks(electronApp)
    const saved = () => read(projects.A)
    await expect(() => expect(saved()).toEqual([])).toPass({ timeout: 10000 })
    const browser = await placement(page, 'current', manual.url)
    const panel = browser.panel
    const rows = panel.locator('[role="button"]')
    const trigger = page.getByRole('button', { name: /^(Quick Links|常用链接)[,，]/ })
    const old = panel.getByText('旧版手册', { exact: true })
    const proof = await evidence(page, info)
    try {
      await browser.prepare()
      await panel.getByRole('button', { name: /^(Add|添加|新增)$/ }).click()
      await panel.getByPlaceholder(/^(Name|名称)$/).fill('旧版手册')
      await panel.getByPlaceholder('https://example.com').fill(`${manual.url}-old`)
      await panel.getByRole('button', { name: /^(Save|保存)$/ }).click()
      let id: string
      await proof.check(
        '查看两条自定义链接',
        '手册各有一条，含默认项共 4 条，两个保存地址不同。',
        panel,
        async () => {
          await checkLinkRows(rows, trigger, 2)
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
          return '列表和应用数据均含两条自定义链接，记录编号与地址各不相同。'
        },
        [partial]
      )
      await proof.check(
        '删除旧版手册并重开列表',
        '计数为 3，应用数据和列表保留原项目手册及两条默认项。',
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
          await checkLinkRows(rows, trigger, 1)
          await expect.poll(saved).toEqual([{ id, name: '项目手册', url: manual.url }])
          await expect(panel.getByText('项目手册', { exact: true })).toBeVisible()
          await expect(
            panel.getByText(manual.url.slice('http://'.length), { exact: true })
          ).toBeVisible()
          return '重开后自定义项仅剩项目手册，原编号和完整地址未变，计数 3。'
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

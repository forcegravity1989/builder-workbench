import { readFileSync } from 'node:fs'
import { expectListOnRailPage, prepareRailPages } from '../../support/rail-visibility'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { projectTest as test } from '../../support/project-links'
import { navigationLayout } from '../../support/sidebar-layout'

const destinations = [
  { key: 'wall', label: '项目墙', button: /^项目墙$/, view: 'activity', heading: /^项目墙/ },
  { key: 'overview', label: '项目总览', button: /^项目总览$/, view: 'activity', heading: /^总览$/ },
  { key: 'tasks', label: '全部任务', button: /^(任务|Tasks)$/i, view: 'tasks' },
  { key: 'automation', label: '自动化', button: /^自动化$/, view: 'automations' },
  { key: 'knowledge', label: '知识库', button: /^知识库$/, view: 'space', heading: /^知识库$/ }
]

for (const rail of [true, false]) {
  const layout = rail ? 'Rail' : 'Footer'
  const versions = '在通用设置的更新卡上对照产品版本和社区版本'
  const source = rail ? '左侧应用栏' : '列表底部'
  const openSettings = `从${source}打开设置`
  const routes = destinations.map((item) => ({
    ...item,
    condition: `pages/${item.key}${layout}`,
    actions: [
      `从${source}打开${item.label}`,
      `在${item.label}点击切换侧边栏`,
      ...(rail ? [] : [`在${item.label}再次点击切换侧边栏`])
    ]
  }))
  test(
    rail
      ? 'M036-02 · 从应用栏进入全局页后列表隐藏，切换侧边栏回到版本工作区'
      : 'M036-03 · 从底栏进入全局页后收放列表仍留在原页，进入设置后列表隐藏',
    {
      annotation: [
        ...pointNotes(
          'M036',
          {
            ...Object.fromEntries(routes.map((item) => [item.condition, item.actions])),
            [`pages/settings${layout}`]: openSettings
          },
          rail ? { M004: { 'identity/updates': versions } } : {}
        ),
        {
          type: '场景',
          description: `从${source}逐页查看项目墙、项目总览、全部任务、自动化、知识库和设置。`
        },
        { type: '环境', description: '本机工作树' },
        {
          type: '前提',
          description: '临时项目的主工作树已选中，任务与自动化入口可用，工作区列表展开。'
        },
        {
          type: '范围',
          description: rail
            ? '核对开发壳的页面、列表和更新卡片，对照本次构建的版本配置。系统关于、安装版和下载另验。'
            : '仅查主窗页面与列表的联动，未验各页数据、历史记录和独立窗口。'
        }
      ]
    },
    async ({ workbenchPage: page }, info) => {
      await prepareRailPages(page)
      const ui = await navigationLayout(page)
      const list = page.locator('[data-worktree-sidebar-container]')
      const toggle = page.getByRole('button', { name: /^(切换侧边栏|Toggle sidebar)$/i })
      const panel = rail ? ui.rail : ui.footer
      const view = () => page.evaluate(() => window.__store!.getState().activeView)
      const proof = await evidence(page, info)
      try {
        if (!rail) {
          await proof.check('收起工作区列表', '独立栏仍显示项目墙。', ui.rail, ui.close)
          await proof.check(
            '展开列表并在实验性设置关闭应用栏后返回',
            '导航位于列表底部。',
            ui.footer,
            ui.bottom
          )
        }
        for (const item of routes) {
          const [enter, toggleOnce, toggleAgain] = item.actions
          const keys = [`M036/${item.condition}`]
          const entry = panel.getByRole('button', { name: item.button })
          const content = item.heading
            ? page.getByRole('heading', { name: item.heading, level: 1 })
            : item.key === 'tasks'
              ? page.locator(
                  '[data-rail-page] [data-contextual-tour-target="tasks-source-filters"]'
                )
              : page
                  .locator('main [data-rail-page]')
                  .getByRole('heading', { name: /^(自动化|Automations)$/i, level: 1 })
          async function inspect(open: boolean) {
            await expect.poll(view).toBe(item.view)
            await expect(content).toBeInViewport()
            if (open) {
              await expect(list).toBeVisible()
              await expect(list).toBeInViewport()
            } else if (rail) {
              await expectListOnRailPage(list)
            } else {
              await expect(list).toBeHidden()
            }
            return `${item.label}页面可见，当前视图 ${await view()}，工作区列表${open ? '展开' : '隐藏'}。`
          }
          await proof.check(
            enter,
            `${item.label}可见，工作区列表${rail ? '隐藏' : '保留'}。`,
            content,
            async () => {
              await expect(list).toBeInViewport()
              await entry.click()
              await expect(entry).toHaveAttribute('aria-current', 'page')
              return inspect(!rail)
            },
            keys
          )
          if (rail) {
            await proof.check(
              toggleOnce,
              '回到版本工作区，工作区列表重新展开。',
              list,
              async () => {
                await toggle.click()
                await expect.poll(view).toBe('terminal')
                await expect(ui.workspace).toHaveAttribute('aria-current', 'page')
                await expect(content).not.toBeInViewport()
                await expect(list).toBeInViewport()
                return `当前视图 ${await view()}，版本工作区选中，列表展开。`
              },
              keys
            )
          } else {
            await proof.check(
              toggleOnce,
              `收起列表，仍显示${item.label}。`,
              content,
              async () => {
                await toggle.click()
                return inspect(false)
              },
              keys
            )
            await proof.check(
              toggleAgain,
              `展开列表，仍显示${item.label}。`,
              list,
              async () => {
                await toggle.click()
                await expect(entry).toHaveAttribute('aria-current', 'page')
                return inspect(true)
              },
              keys
            )
            await ui.workspace.click()
            await expect.poll(view).toBe('terminal')
          }
        }
        const settings = page.locator('[data-settings-sidebar]')
        await proof.check(
          openSettings,
          '显示设置分类，不显示工作区列表。',
          settings,
          async () => {
            await expect(list).toBeInViewport()
            await panel.getByRole('button', { name: /^(设置|Settings)$/i }).click()
            await expect(settings).toBeInViewport()
            await expect.poll(view).toBe('settings')
            await expect(list).toBeHidden()
            return `当前视图 ${await view()}，设置分类可见，工作区列表隐藏。`
          },
          [`M036/pages/settings${layout}`]
        )
        if (rail) {
          const card = page.locator('[class~="@container/about-status"]')
          await proof.check(
            versions,
            'Monica 产品版与 Orca 基线分两处显示，版本分别与正在运行的桌面程序一致。',
            card,
            async () => {
              await settings.getByText(/^(通用|General)$/i).click()
              const info = await page.evaluate(() => window.api.updater.getVersionInfo())
              const version = (file: string): string =>
                JSON.parse(readFileSync(file, 'utf8')).version
              const adhoc = process.env.ORCA_WIN_ADHOC === '1' || process.env.ORCA_MAC_ADHOC === '1'
              const productVersion =
                process.env.WORKBENCH_RELEASE_VERSION?.trim() ||
                (adhoc && process.env.ORCA_ADHOC_BUILD_VERSION?.trim()) ||
                version('config/workbench-release-baseline.json')
              expect(info).toMatchObject({
                product: 'monica',
                productVersion,
                upstreamVersion: version('package.json')
              })
              if (
                !info.productVersion ||
                !info.upstreamVersion ||
                info.productVersion === info.upstreamVersion
              ) {
                throw new Error('需要产品版和社区版可区分的工作台，不能用同一个版本号判断来源')
              }
              const product = card.getByText(`Monica ${info.productVersion.split('-')[0]}`, {
                exact: true
              })
              await expect(product).toBeVisible()
              await expect
                .poll(() => product.locator('..').textContent())
                .toBe(`Monica ${info.productVersion}`)
              const upstream = card.getByText(`Orca ${info.upstreamVersion}`, { exact: true })
              await expect(upstream).toBeVisible()
              return `显示 Monica ${info.productVersion} 和 ${await upstream.innerText()}。`
            },
            ['M004/identity/updates']
          )
        }
      } finally {
        await proof.close()
      }
    }
  )
}

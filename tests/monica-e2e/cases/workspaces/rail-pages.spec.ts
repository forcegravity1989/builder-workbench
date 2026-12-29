import { readFileSync } from 'node:fs'
import { expectListOnRailPage, prepareRailPages } from '../../support/rail-visibility'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { projectTest } from '../../support/project-links'
import { navigationLayout } from '../../support/sidebar-layout'

const destinations = [
  { key: 'wall', label: '项目墙', button: /^项目墙$/, view: 'activity', heading: /^项目墙/ },
  { key: 'overview', label: '项目总览', button: /^项目总览$/, view: 'activity', heading: /^总览$/ },
  { key: 'tasks', label: '全部任务', button: /^(任务|Tasks)$/i, view: 'tasks' },
  { key: 'automation', label: '自动化', button: /^自动化$/, view: 'automations' },
  { key: 'knowledge', label: '知识库', button: /^知识库$/, view: 'space', heading: /^知识库$/ }
]

for (const rail of [true, false]) {
  const test: typeof projectTest = rail
    ? projectTest
    : projectTest.extend({
        launchEnv: async ({ launchEnv }, provide) => provide({ ...launchEnv, DO_NOT_TRACK: '1' })
      })
  const privacy = '在隐私与遥测中查看环境禁用提示和原有统计偏好'
  const projectKey = rail ? 'settings/rail' : 'settings/footer'
  const measureProject = '从项目操作菜单进入项目设置，对照 v1.5.1 的通用行位置和间距'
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
            [`pages/settings${layout}`]: openSettings,
            [projectKey]: measureProject
          },
          rail
            ? { M004: { 'identity/updates': versions } }
            : { M020: { 'consent/policy': privacy } }
        ),
        {
          type: '场景',
          description: `从${source}逐页查看项目墙、项目总览、全部任务、自动化、知识库和设置。返回工作区后从项目操作菜单打开项目设置，核对通用行。`
        },
        { type: '环境', description: '本机工作树' },
        {
          type: '前提',
          description: `临时项目的主工作树已选中，任务与自动化入口可用，工作区列表展开。对照仅测主窗口 1440 × 900、100% 缩放。${
            rail ? '' : '隔离配置原已开启共享使用数据，启动环境设置 DO_NOT_TRACK=1。'
          }`
        },
        {
          type: '范围',
          description: rail
            ? '核对开发壳的页面、列表和更新卡片，对照本次构建的版本配置。项目设置位置对照 Windows v1.5.1。系统关于、安装版和下载另验。'
            : '核对页面、列表和环境禁用时的统计偏好。项目设置位置对照 Windows v1.5.1。未验管理策略、主动关闭后的重启或网络传输。'
        }
      ]
    },
    async ({ workbenchPage: page, electronApp }, info) => {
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
        } else {
          const section = page.locator('[data-settings-section="privacy"]')
          await proof.check(
            privacy,
            '已保存的共享偏好仍为开启，环境限制使实际统计停用，开关不可操作并说明原因。',
            section,
            async () => {
              await settings.getByText(/^(隐私与遥测|Privacy & Telemetry)$/i).click()
              const toggle = section.getByRole('switch', {
                name: /^(共享使用数据|Share usage data)$/i
              })
              await expect(toggle).toBeChecked()
              await expect(toggle).toBeDisabled()
              await expect(toggle).toHaveAccessibleDescription(/DO_NOT_TRACK/)
              await expect(section.locator('#privacy-pane-blocked-helper')).toBeVisible()
              const state = await page.evaluate(async () => {
                const saved = (await window.api.settings.get()).telemetry
                return {
                  preference: saved?.optedIn,
                  applied: saved?.workbenchDefaultOnApplied,
                  consent: await window.api.telemetryGetConsentState()
                }
              })
              expect(state).toEqual({
                preference: true,
                applied: true,
                consent: { effective: 'disabled', reason: 'do_not_track' }
              })
              return '主进程保留已开启偏好和一次迁移标志，实际状态为禁用。界面显示 DO_NOT_TRACK 并锁定开关。'
            },
            ['M020/consent/policy']
          )
        }
        const row = page
          .locator('button[data-settings-row]')
          .filter({ has: page.getByText(/^(通用|General)$/i) })
        await proof.check(
          measureProject,
          '1440 × 900、100% 缩放下，通用行左右缘为 533 和 1211，顶端为 189。图标框与标题相距 14，箭头右对齐。',
          row,
          async () => {
            await settings.getByRole('button', { name: /^(返回应用|Back to app)$/i }).click()
            await expect(settings).toBeHidden()
            await expect.poll(view).toBe('terminal')
            await expect(list).toBeInViewport()
            const win = await electronApp.browserWindow(page)
            await win.evaluate((window) => window.setContentSize(1440, 900))
            await expect
              .poll(() => page.evaluate(() => [innerWidth, innerHeight]))
              .toEqual([1440, 900])
            await expect(panel).toBeInViewport()
            await expect(rail ? ui.footer : ui.rail).toHaveCount(0)
            await page.evaluate(() => window.__store!.getState().setGroupBy('repo'))
            const header = list.locator('[data-repo-header-id][aria-expanded]')
            await header.hover()
            const menu = header
              .locator('xpath=ancestor::*[@data-worktree-virtual-row][1]')
              .locator('[data-repo-header-actions-menu-trigger]')
            await menu.click()
            await page.getByRole('menuitem', { name: /^(项目设置|Project Settings)$/i }).click()
            await expect(row).toBeInViewport()
            await expect(
              row.getByText(/显示名称、图标、Jira|Display name, icon, Jira/i)
            ).toBeVisible()
            expect(await win.evaluate((window) => window.webContents.getZoomFactor())).toBe(1)
            // #1277 measured the icon's enclosing square and the arrow viewport in CSS pixels.
            const measure = () =>
              row.evaluate(async (el) => {
                await document.fonts.ready
                const box = el.getBoundingClientRect()
                const icon = el.querySelector(':scope > span:first-child:has(svg)')
                const title = el.querySelector(
                  ':scope > span:nth-child(2) > span > span:first-child'
                )
                const arrow = el.querySelector(':scope > svg:last-child')
                if (!icon || !title || !arrow) {
                  throw new Error('项目设置通用行缺少图标、标题或箭头')
                }
                return [
                  innerWidth,
                  innerHeight,
                  box.left,
                  box.right,
                  box.top,
                  title.getBoundingClientRect().left - icon.getBoundingClientRect().right,
                  box.right - arrow.getBoundingClientRect().right
                ].map(Math.round)
              })
            const baseline = [1440, 900, 533, 1211, 189, 14, 0]
            await expect.poll(measure).toEqual(baseline)
            const result = await measure()
            expect(result).toEqual(baseline)
            return `100% 缩放，按 CSS 像素读出窗口宽、高、行左缘、右缘、顶端、图文间距、箭头右侧间距依次为 ${result.join(
              '、'
            )}。`
          },
          [`M036/${projectKey}`]
        )
      } finally {
        await proof.close()
      }
    }
  )
}

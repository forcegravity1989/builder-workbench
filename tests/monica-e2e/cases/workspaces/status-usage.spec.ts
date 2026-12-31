import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { navigationLayout } from '../../support/sidebar-layout'
import { notes } from '../../support/version-projects'
const base = '无左侧插件时核对首个用量内容与标题栏标志'
const order = '显示两个左侧插件，切换到底栏后复查顺序'
const point = ['M036/statusBarAlignment']
test(
  'M036-15 · 状态栏首个用量内容对齐标志，有左侧插件时保留插件顺序',
  notes(
    'M036',
    { statusBarAlignment: [base, order] },
    '在同一窗口先量首个可见用量，再加入两个插件项并切换应用栏。',
    'Windows 自绘标题栏，隔离配置。使用测试用量快照和两个无命令的本地插件声明。',
    '量取实际可见元素的 CSS 像素，未连接账号或安装插件。'
  ),
  async ({ workbenchPage: page, electronApp }, info) => {
    test.skip(process.platform !== 'win32', '需要 Windows 自绘标题栏')
    const nav = await navigationLayout(page)
    await nav.left()
    const proof = await evidence(page, info)
    const logo = page.locator('.workbench-titlebar-logo')
    const bar = page.locator('[data-workbench-status-bar]')
    const group = bar.locator('[data-plugin-status-bar-group="left"]')
    const usage = bar.locator('[data-usage-row] [data-usage-trigger]')
    async function seed() {
      await page.evaluate(() =>
        window.__store!.setState((s) => ({
          statusBarVisible: true,
          statusBarItems: ['claude'],
          statusBarUsageMode: 'compact',
          detectedAgentIds: ['claude'],
          rateLimits: {
            ...s.rateLimits,
            claude: {
              provider: 'claude',
              status: 'ok',
              session: {
                usedPercent: 37,
                windowMinutes: 300,
                resetsAt: null,
                resetDescription: null
              },
              weekly: null,
              updatedAt: Date.now(),
              error: null
            }
          }
        }))
      )
      await expect(usage).toBeInViewport()
      await expect(usage).toContainText(/(37|63)%/)
    }
    async function positions() {
      const a = group.getByText('左乙', { exact: true })
      const b = group.getByText('左甲', { exact: true })
      for (const item of [a, b, usage]) {
        await expect(item).toBeInViewport({ ratio: 1 })
      }
      const boxes = await Promise.all(
        [a, b, usage].map(async (item) => (await item.boundingBox())!)
      )
      expect(boxes[0].x + boxes[0].width).toBeLessThanOrEqual(boxes[1].x)
      expect(boxes[1].x + boxes[1].width).toBeLessThanOrEqual(boxes[2].x)
      return boxes.map((r) => r.x).join('、')
    }
    try {
      await proof.check(
        base,
        '标志与首个可见用量内容的左缘均距窗口左缘 10 像素。',
        bar,
        async () => {
          await seed()
          await expect(group).toHaveCount(0)
          await expect(logo).toBeInViewport()
          const mark = (await logo.boundingBox())!
          const content = usage.locator(':scope > :not(.sr-only):visible').first()
          await expect(content).toBeInViewport()
          const value = (await content.boundingBox())!
          expect(mark.x).toBe(10)
          expect(value.x).toBe(mark.x)
          return `标志左缘 ${mark.x}，用量内容左缘 ${value.x}，读数 ${await usage.innerText()}`
        },
        point
      )
      await proof.check(
        order,
        '左乙、左甲、用量按声明顺序排列，关闭应用栏后顺序不变。',
        bar,
        async () => {
          await electronApp.evaluate(({ ipcMain, BrowserWindow }) => {
            ipcMain.removeHandler('plugins:list')
            ipcMain.handle('plugins:list', () =>
              ['左乙', '左甲'].map((name, i) => ({
                pluginKey: `fixture/left-${i}`,
                name,
                version: '1.0.0',
                publisher: 'fixture',
                status: 'idle',
                official: false,
                bundled: false,
                hasWorker: false,
                restarts: 0,
                needsReconsent: false,
                isDev: false,
                capabilities: [],
                commands: [],
                panels: [],
                consentFingerprint: null,
                statusBarItems: [{ id: 'marker', alignment: 'left', text: name, tooltip: name }]
              }))
            )
            for (const w of BrowserWindow.getAllWindows()) {
              w.webContents.send('plugins:changed', {
                pluginKey: 'fixture/left-0',
                kind: 'installed'
              })
            }
          })
          const before = await positions()
          await nav.close()
          await nav.bottom()
          await seed()
          return `左乙、左甲、用量的左缘依次为 ${before}；切换后为 ${await positions()}`
        },
        point
      )
    } finally {
      await proof.close()
    }
  }
)

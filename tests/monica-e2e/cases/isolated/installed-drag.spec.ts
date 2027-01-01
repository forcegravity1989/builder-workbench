import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import {
  desktopShot,
  inspectWindows,
  install,
  readProfile,
  seed,
  withProgram
} from '../../support/installed-runtime'
import { pointNotes } from '../../support/point-notes'
import { handleStatusNotice } from '../../support/status-notice'

const action = '在版本计划上方拖动标题栏空白处，核对窗口和两侧栏'
test(
  'M055-02 · 拖动材料上方空白处，窗口移动且当前版本和两侧栏保持不变',
  {
    annotation: [
      ...pointNotes('M055', { 'controls/drag': action }),
      { type: '环境', description: '隔离安装版' },
      { type: '场景', description: '新建版本计划，在未最大化窗口向右下拖动标题栏。' },
      {
        type: '前提',
        description:
          '断网 Windows 11 专用虚拟机快照，本轮新版安装包已支持版本计划，测试账号独占交互桌面。'
      },
      { type: '范围', description: '使用虚拟机系统指针并读取原生窗口坐标。未发送会话或测试多屏。' }
    ]
  },
  async ({ browserName }, info) => {
    test.skip(
      process.env.MONICA_E2E_CASE !== 'M055-02' ||
        process.env.MONICA_E2E_INSTALLED !== '1' ||
        process.env.MONICA_E2E_VM_DRAG !== '1',
      '仅在明确授权拖窗的断网虚拟机运行'
    )
    expect(process.platform).toBe('win32')
    expect(browserName).toBe('chromium')
    expect(
      Object.keys(process.env).filter((k) =>
        /^GIT_|^ORCA_|^WORKBENCH_|^VITE_|^ELECTRON_RUN_AS_NODE$/i.test(k)
      )
    ).toEqual([])
    const runId = randomUUID().replaceAll('-', '')
    await test.step(action, async () => {
      const expected = '窗口的横纵坐标同时增加，尺寸、版本、左右侧栏状态均不变。'
      await info.attach('预期', {
        body: JSON.stringify({ action, expected }),
        contentType: 'application/json'
      })
      const setup = await install(runId, 'Profile')
      const profile = seed(setup, 'workbench')
      await withProgram(setup.exe, async (shell) => {
        const { page, app, pid } = shell
        await handleStatusNotice(page)
        await readProfile(shell, profile)
        const win = await app.browserWindow(page)
        await win.evaluate((w) => {
          if (w.isFullScreen()) {
            w.setFullScreen(false)
          }
          if (w.isMaximized()) {
            w.unmaximize()
          }
        })
        const normal = () =>
          win.evaluate(
            (w) => w.isVisible() && !w.isMaximized() && !w.isFullScreen() && !w.isMinimized()
          )
        await expect.poll(normal).toBe(true)
        const section = page.locator('[data-workbench-version-section]')
        await section.locator(':scope > [role=button][aria-expanded]').hover()
        await section.getByRole('button', { name: '新建版本', exact: true }).click()
        const dialog = page.getByRole('dialog', { name: '新建版本' })
        const version = 'v7.6'
        await dialog.getByPlaceholder('例如 v0.9').fill(version)
        await dialog.getByRole('button', { name: '创建版本', exact: true }).click()
        await expect(dialog).toBeHidden({ timeout: 45000 })
        const title = page.locator('.vc-board-slot:visible .vc-board-titlebar')
        const right = page.locator('[data-right-sidebar-open]')
        const unchanged = async () => {
          await expect(title).toBeInViewport()
          await expect(section).toBeInViewport()
          await expect(right).not.toBeInViewport()
          await expect(page.locator('.g3-version-bound:visible')).toHaveText(version)
          expect(await normal()).toBe(true)
        }
        if (await right.isVisible()) {
          await page.getByRole('button', { name: /^(切换右侧边栏|Toggle right sidebar)$/i }).click()
        }
        await unchanged()
        await win.evaluate((w) => w.focus())
        await expect.poll(() => win.evaluate((w) => w.isFocused())).toBe(true)
        expect(await app.evaluate(({ app }) => app.getVersion())).toBe(setup.version)
        const point = await title.evaluate((el) => {
          const r = el.getBoundingClientRect()
          const y = Math.floor(r.y + r.height / 2)
          for (let x = Math.floor(r.x + r.width / 2); x >= r.x + 12; x -= 8) {
            if (document.elementFromPoint(x, y) === el) {
              return { x, y }
            }
          }
          throw new Error('标题栏无可用空白')
        })
        const before = await win.evaluate((w) => w.getBounds())
        const target = await win.evaluate((w) => ({
          rect: w.getContentBounds(),
          handle: w.getNativeWindowHandle().readBigUInt64LE().toString(),
          zoom: w.webContents.getZoomFactor()
        }))
        const scale = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor)
        expect(await app.evaluate(({ screen }) => screen.getAllDisplays().length)).toBe(1)
        const hit = await app.evaluate(
          ({ screen }, { rect, zoom, point }) =>
            screen.dipToScreenPoint({
              x: Math.round(rect.x + point.x * zoom),
              y: Math.round(rect.y + point.y * zoom)
            }),
          { ...target, point }
        )
        await desktopShot(shell, info, action, '移动前')
        const dpi = Number(
          await inspectWindows(
            'drag',
            '-RunId',
            runId,
            '-AppPid',
            String(pid),
            '-Handle',
            target.handle,
            '-X',
            String(hit.x),
            '-Y',
            String(hit.y)
          )
        )
        expect(dpi).toBe(Math.round(96 * scale))
        const bounds = () => win.evaluate((w) => w.getBounds())
        await expect
          .poll(async () => {
            const r = await bounds()
            return r.x > before.x && r.y > before.y
          })
          .toBe(true)
        await unchanged()
        const after = await bounds()
        expect(after).toMatchObject({ width: before.width, height: before.height })
        expect(Math.abs((after.x - before.x) * scale - 72)).toBeLessThanOrEqual(2 * scale)
        expect(Math.abs((after.y - before.y) * scale - 48)).toBeLessThanOrEqual(2 * scale)
        await desktopShot(shell, info, action)
        await info.attach('实测', {
          body: JSON.stringify({
            before,
            after,
            dpi,
            release: setup.version,
            version,
            left: '展开',
            right: '收起'
          }),
          contentType: 'text/plain'
        })
        await info.attach('已核对条件', {
          body: JSON.stringify({ action, ids: ['M055/controls/drag'] }),
          contentType: 'application/json'
        })
      })
    })
  }
)

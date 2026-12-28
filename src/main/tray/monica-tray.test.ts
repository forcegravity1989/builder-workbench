import { EventEmitter } from 'node:events'
import { it, expect, vi } from 'vitest'
import type { TrayMenuItem } from './mac-menu-bar-tray'

const tray = Object.assign(new EventEmitter(), {
  setToolTip: vi.fn(),
  setImage: vi.fn(),
  setContextMenu: vi.fn(),
  isDestroyed: () => false,
  destroy: vi.fn()
})
const build = vi.fn((items: TrayMenuItem[]) => items)
vi.mock('electron', () => ({
  Tray: class {
    constructor() {
      return tray
    }
  },
  Menu: { buildFromTemplate: build },
  nativeTheme: {}
}))
vi.mock('../window/desktop-integration/app-icon', () => ({
  createAppIconImage: () => ({ resize: () => ({}) })
}))
vi.mock('../menu/app-menu-quit-item', () => ({ quitAndStopAllSessionsMenuText: () => 'Quit' }))
vi.mock('./mac-menu-bar-tray', () => ({ MacMenuBarTray: class {} }))
vi.mock('./mac-menu-bar-host', () => ({}))
vi.mock('./mac-menu-bar-image', () => ({}))
vi.mock('./tray-attention-icon', () => ({}))
vi.mock('./linux-tray-host', () => ({}))
vi.mock('../i18n/system-language', () => ({}))
vi.mock('../window/desktop-integration/appkit-scene-mutation', () => ({}))

it('Windows 托盘显示 Monica，单击图标和菜单打开项各唤起一次主窗口', async () => {
  const platform = process.platform
  vi.stubEnv('WORKBENCH_SHELL', '1')
  Object.defineProperty(process, 'platform', { value: 'win32' })
  try {
    const { createSystemTray, destroySystemTray } = await import('./system-tray')
    const onOpen = vi.fn()
    try {
      createSystemTray({
        appIcon: null,
        isDevInstance: false,
        devInstanceLabel: null,
        onOpen,
        onOpenSettings: vi.fn(),
        onCheckForUpdates: vi.fn(),
        onQuit: vi.fn(),
        installId: 'fixture'
      })
      expect(tray.setToolTip).toHaveBeenCalledWith('Monica')
      const [menu] = build.mock.calls[0]
      expect(tray.setContextMenu).toHaveBeenCalledWith(menu)
      const open = menu.find((item) => 'id' in item && item.id === 'open')
      if (!open || !('click' in open) || !open.click) {
        throw new Error('托盘缺少打开操作')
      }
      expect(open.label).toBe('Open Monica')
      tray.emit('click')
      expect(onOpen).toHaveBeenCalledTimes(1)
      open.click()
      expect(onOpen).toHaveBeenCalledTimes(2)
    } finally {
      await destroySystemTray()
    }
  } finally {
    Object.defineProperty(process, 'platform', { value: platform })
    vi.unstubAllEnvs()
  }
})

import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { configureDevUserDataPath, patchPackagedProcessPath } from './configure-process'
import { repairWorkbenchShortcutIds } from './windows-startup/workbench-shortcut-ids'

const { setPath, readShortcutLink, writeShortcutLink } = vi.hoisted(() => ({
  setPath: vi.fn(),
  readShortcutLink: vi.fn(),
  writeShortcutLink: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: (key: string) => (key === 'appData' ? 'roaming' : 'unexpected'),
    setPath
  },
  shell: { readShortcutLink, writeShortcutLink }
}))

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
const originalPath = process.env.PATH
const originalPathCapital = process.env.Path

afterEach(() => {
  vi.unstubAllEnvs()
  if (originalPlatform) {
    Object.defineProperty(process, 'platform', originalPlatform)
  }
  process.env.PATH = originalPath
  if (originalPathCapital === undefined) {
    delete process.env.Path
  } else {
    process.env.Path = originalPathCapital
  }
})

it('prepends Windows shims and appends npm, pnpm, and Yarn bins behind the inherited PATH', () => {
  const home = homedir()
  const system = 'C:\\Windows\\System32'
  Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
  delete process.env.Path
  process.env.PATH = system

  patchPackagedProcessPath()

  const segments = (process.env.PATH ?? '').split(';')
  for (const shim of [join(home, '.volta', 'bin'), join(home, '.local', 'bin')]) {
    expect(segments.indexOf(shim)).toBeGreaterThan(-1)
    expect(segments.indexOf(shim)).toBeLessThan(segments.indexOf(system))
  }
  for (const fallback of [
    join(home, 'AppData', 'Roaming', 'npm'),
    join(home, 'AppData', 'Local', 'pnpm'),
    join(home, 'AppData', 'Local', 'Yarn', 'bin')
  ]) {
    expect(segments.indexOf(fallback)).toBeGreaterThan(segments.indexOf(system))
  }
})

it('keeps packaged Monica settings separate and only repairs its own old Orca shortcut IDs', () => {
  vi.stubEnv('ORCA_E2E_USER_DATA_DIR', undefined)
  vi.stubEnv('ORCA_PRODUCT_NAME', undefined)
  vi.stubEnv('WORKBENCH_SHELL', '1')
  const windows = join('roaming', 'Microsoft', 'Windows')
  const menu = join(windows, 'Start Menu', 'Programs', 'Monica.lnk')
  const pinned = join(
    windows,
    'Internet Explorer',
    'Quick Launch',
    'User Pinned',
    'TaskBar',
    'Monica.lnk'
  )
  const old = { target: process.execPath.toUpperCase(), appUserModelId: 'com.stablyai.orca' }
  const id = 'test.monica'
  configureDevUserDataPath(false)
  expect(setPath).toHaveBeenCalledExactlyOnceWith('userData', join('roaming', 'workbench'))
  readShortcutLink.mockReturnValue(old)
  repairWorkbenchShortcutIds(id)
  expect(writeShortcutLink.mock.calls).toEqual([
    [menu, 'update', { target: old.target, appUserModelId: id }],
    [pinned, 'update', { target: old.target, appUserModelId: id }]
  ])

  writeShortcutLink.mockClear()
  readShortcutLink.mockImplementation((file: string) =>
    file === menu ? { ...old, target: 'other-install.exe' } : { ...old, appUserModelId: 'custom' }
  )
  repairWorkbenchShortcutIds(id)
  expect(writeShortcutLink).not.toHaveBeenCalled()

  vi.stubEnv('WORKBENCH_SHELL', undefined)
  setPath.mockClear()
  readShortcutLink.mockClear()
  configureDevUserDataPath(false)
  repairWorkbenchShortcutIds(id)
  expect(setPath).not.toHaveBeenCalled()
  expect(readShortcutLink).not.toHaveBeenCalled()
})

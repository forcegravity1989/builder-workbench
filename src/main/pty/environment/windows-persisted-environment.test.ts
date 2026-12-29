import { expect, it, vi } from 'vitest'
import { prepareWindowsPtyEnvironment } from '../../ipc/pty/spawn/windows-spawn-environment'
import {
  applyWindowsLaunchEnvironment,
  readWindowsLaunchEnvironment,
  resolveWindowsSavedEnvironment
} from './windows-persisted-environment'
import {
  loadWindowsNativeRegistry,
  WINDOWS_REG_EXPAND_SZ,
  WINDOWS_REG_SZ
} from '../../windows/windows-native-registry'
import { USER_ENVIRONMENT_KEY } from './windows-path-registry-reader'

vi.mock(import('../../windows/windows-native-registry'), async (original) => ({
  ...(await original()),
  loadWindowsNativeRegistry: vi.fn()
}))

const literal = (value: string) => ({ type: WINDOWS_REG_SZ, value })
const expand = (value: string) => ({ type: WINDOWS_REG_EXPAND_SZ, value })

it('expands machine values before applying user overrides and profile variables', () => {
  const machine = {
    BW_BIN: expand('%bw_root%\\bin'),
    BW_ROOT: literal('C:\\system'),
    BW_LIB: literal('C:\\common'),
    BW_UNKNOWN: expand('%USERPROFILE%\\%BW_ONLY%\\%STALE%'),
    Path: expand('%SystemRoot%\\System32')
  }
  const inherited = { SYSTEMROOT: 'C:\\Windows', USERPROFILE: 'D:\\me', STALE: 'old' }
  const user = {
    bw_root: literal('D:\\user'),
    BW_LIB: expand('%Bw_Lib%;%bw_root%\\extra'),
    BW_ONLY: expand('%USERPROFILE%\\%BW_BIN%'),
    BW_PATH: expand('%Path%'),
    BW_LITERAL: literal('%BW_ROOT%')
  }
  expect(Object.fromEntries(resolveWindowsSavedEnvironment(machine, user, inherited))).toEqual({
    BW_ROOT: 'D:\\user',
    BW_BIN: 'C:\\system\\bin',
    BW_LIB: 'C:\\common;D:\\user\\extra',
    BW_UNKNOWN: '%USERPROFILE%\\%BW_ONLY%\\%STALE%',
    BW_ONLY: 'D:\\me\\C:\\system\\bin',
    BW_PATH: 'C:\\Windows\\System32',
    BW_LITERAL: '%BW_ROOT%'
  })

  // Open a terminal and prepare a chat from the same saved settings, then edit and delete them.
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  const saved = new Map([['BW_ONLY', literal('old')]])
  const loader = vi.mocked(loadWindowsNativeRegistry)
  loader.mockReturnValue({
    HK: { LM: 1, CU: 2 },
    getRegistryKey: (root, key) =>
      root === 1
        ? { BW_BIN: literal('system') }
        : key === USER_ENVIRONMENT_KEY
          ? Object.fromEntries(saved)
          : {}
  })
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const launch = () => {
      const removed: string[] = []
      const terminal = prepareWindowsPtyEnvironment(undefined, removed)
      const chat = applyWindowsLaunchEnvironment(
        { Bw_Only: 'inherited' },
        readWindowsLaunchEnvironment()
      )
      return { terminal, chat, removed }
    }
    const old = launch()
    saved.set('BW_ONLY', literal('changed'))
    saved.set('BW_NEW', literal('new'))
    const changed = launch()
    saved.delete('BW_ONLY')
    const next = launch()
    for (const key of ['terminal', 'chat'] as const) {
      expect(old[key]).toEqual({ BW_BIN: 'system', BW_ONLY: 'old' })
      expect(changed[key]).toEqual({ BW_BIN: 'system', BW_ONLY: 'changed', BW_NEW: 'new' })
      expect(next[key]).toEqual({ BW_BIN: 'system', BW_NEW: 'new' })
    }
    expect(next.removed).toContain('BW_ONLY')
  } finally {
    Object.defineProperty(process, 'platform', platform)
    loader.mockReset()
  }
})

it('respects login overrides without importing unrelated session variables', () => {
  const machine = { USERNAME: literal('SYSTEM') }
  const volatile = {
    UserName: literal('alice'),
    APPDATA: literal('real'),
    SESSIONNAME: literal('Console')
  }
  expect(
    Object.fromEntries(
      resolveWindowsSavedEnvironment(machine, {}, {}, volatile, new Set(['APPDATA']))
    )
  ).toEqual({
    USERNAME: 'alice',
    APPDATA: 'real'
  })
})

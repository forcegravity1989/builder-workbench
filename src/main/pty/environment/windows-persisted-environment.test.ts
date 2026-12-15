import { expect, it } from 'vitest'
import { resolveWindowsSavedEnvironment } from './windows-persisted-environment'
import { WINDOWS_REG_EXPAND_SZ, WINDOWS_REG_SZ } from '../../windows/windows-native-registry'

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

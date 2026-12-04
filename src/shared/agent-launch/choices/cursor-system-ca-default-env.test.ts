import { describe, expect, it } from 'vitest'
import {
  CURSOR_SYSTEM_CA_ENV_NAME,
  CURSOR_SYSTEM_CA_ENV_VALUE,
  migrateCursorSystemCaDefaultEnv
} from './cursor-system-ca-default-env'

describe('migrateCursorSystemCaDefaultEnv', () => {
  it('seeds Cursor when no agent env is configured', () => {
    const result = migrateCursorSystemCaDefaultEnv({}, undefined, 'win32')

    expect(result.settings.agentDefaultEnv).toEqual({
      cursor: { [CURSOR_SYSTEM_CA_ENV_NAME]: CURSOR_SYSTEM_CA_ENV_VALUE }
    })
    expect(result.settings.cursorSystemCaEnvDefaultedOnWindows).toBe(true)
    expect(result.needsSave).toBe(true)
  })

  it('appends after the entries the user already configured', () => {
    const result = migrateCursorSystemCaDefaultEnv(
      { cursor: { CURSOR_API_KEY: 'k', OTHER: 'v' } },
      undefined,
      'win32'
    )

    expect(Object.keys(result.settings.agentDefaultEnv?.cursor ?? {})).toEqual([
      'CURSOR_API_KEY',
      'OTHER',
      CURSOR_SYSTEM_CA_ENV_NAME
    ])
    expect(result.settings.agentDefaultEnv?.claude).toBeUndefined()
  })

  it('keeps an existing spelling of the same name instead of adding a duplicate', () => {
    const result = migrateCursorSystemCaDefaultEnv(
      { cursor: { node_use_system_ca: '0' } },
      undefined,
      'win32'
    )

    expect(result.settings.agentDefaultEnv).toEqual({ cursor: { node_use_system_ca: '0' } })
    expect(result.settings.cursorSystemCaEnvDefaultedOnWindows).toBe(true)
  })

  it('leaves a removal alone once the guard is stamped', () => {
    const result = migrateCursorSystemCaDefaultEnv({ cursor: {} }, true, 'win32')

    expect(result.settings.agentDefaultEnv).toEqual({ cursor: {} })
    expect(result.needsSave).toBe(false)
  })

  it('does not seed outside Windows', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const result = migrateCursorSystemCaDefaultEnv({}, undefined, platform)

      expect(result.settings.agentDefaultEnv).toEqual({})
      expect(result.settings.cursorSystemCaEnvDefaultedOnWindows).toBeUndefined()
      expect(result.needsSave).toBe(false)
    }
  })
})

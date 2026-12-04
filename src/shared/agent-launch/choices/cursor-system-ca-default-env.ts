import type { GlobalSettings } from '../../settings/global-settings-types'
import { permissionEnvNameMatches } from '../permissions/agent-permission-env'

/** Corporate gateways re-sign Cursor's agent stream with an enterprise root that Node's bundled
 * list does not carry, so the agent dies with `self-signed certificate in certificate chain`.
 * This makes the bundled Node also read the OS trust store, where that root is already installed. */
export const CURSOR_SYSTEM_CA_ENV_NAME = 'NODE_USE_SYSTEM_CA'
export const CURSOR_SYSTEM_CA_ENV_VALUE = '1'

type CursorSystemCaEnvSettings = Pick<
  GlobalSettings,
  'agentDefaultEnv' | 'cursorSystemCaEnvDefaultedOnWindows'
>

/** Windows only: that is where the enterprise root is trusted through the OS store, and where the
 * failure was verified. The guard is one-shot so a user who deletes the entry keeps it deleted. */
export function migrateCursorSystemCaDefaultEnv(
  agentDefaultEnv: GlobalSettings['agentDefaultEnv'],
  alreadyDefaulted: boolean | undefined,
  platform: NodeJS.Platform
): { settings: CursorSystemCaEnvSettings; needsSave: boolean } {
  const existing = agentDefaultEnv ?? {}
  if (platform !== 'win32' || alreadyDefaulted === true) {
    return {
      settings: {
        agentDefaultEnv: existing,
        cursorSystemCaEnvDefaultedOnWindows: alreadyDefaulted
      },
      needsSave: false
    }
  }
  const cursorEnv = existing.cursor
  // Windows environment names are case-insensitive, so an existing spelling wins over ours.
  const alreadyConfigured = Object.keys(cursorEnv ?? {}).some((name) =>
    permissionEnvNameMatches(name, CURSOR_SYSTEM_CA_ENV_NAME, platform)
  )
  return {
    settings: {
      agentDefaultEnv: alreadyConfigured
        ? existing
        : {
            ...existing,
            cursor: {
              ...cursorEnv,
              [CURSOR_SYSTEM_CA_ENV_NAME]: CURSOR_SYSTEM_CA_ENV_VALUE
            }
          },
      cursorSystemCaEnvDefaultedOnWindows: true
    },
    needsSave: true
  }
}

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  keptSharedHostEnvironmentIds,
  listSharedHostEnvironments,
  setSharedHosts,
  sharedHostsReady
} from '../../../shared/remote-runtime/pairing/shared-host-keys'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { installConnectorHost } from '../../connector-cloud/connector-host-install'
import { installMainProcessConnectorCloud } from './main-process-connector-startup'

vi.mock('../main-process-state', () => ({ mainProcessState: { core: { runtime: {} }, store: {} } }))
vi.mock('./cloud-lifecycle', () => ({ isMainProcessCloudFenced: () => false }))
vi.mock('../../orca-profiles/profile-storage-paths', () => ({ getProfileUserDataPath: vi.fn() }))
vi.mock('../../connector-cloud/connector-host-install', () => ({ installConnectorHost: vi.fn() }))
vi.mock('../../bots/shared-with-me/shared-bot-host-store', () => ({
  SHARED_BOT_HOSTS_FILENAME: 'shared-bot-hosts.json'
}))
vi.mock('../../bots/shared-with-me/shared-bot-host-key', () => ({}))
vi.mock('../../bots/team-share/team-sharing-switch', () => ({}))
vi.mock('../../ipc/shared-bot-hosts', () => ({}))
vi.mock('../../browser/guest-lifecycle/manager/browser-manager', () => ({}))
vi.mock('../../google/google-setup-host-watch', () => ({}))
vi.mock('../../power/system-power-lifecycle', () => ({}))
vi.mock('electron', () => ({}))

// M206–M212 share this startup prerequisite. It does not prove any remote action.
it('配对主机查询不等待云登录，有旧共享记录时暂缓清理历史', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'monica-hosts-'))
  vi.stubEnv('WORKBENCH_SHELL', '1')
  vi.mocked(getProfileUserDataPath).mockReturnValue(profile)
  try {
    for (const legacy of [false, true]) {
      setSharedHosts(null)
      if (legacy) {
        writeFileSync(join(profile, 'shared-bot-hosts.json'), 'unreadable old data')
      }
      const waiting = sharedHostsReady()
      installMainProcessConnectorCloud(false)
      await waiting
      expect(installConnectorHost).not.toHaveBeenCalled()
      expect(listSharedHostEnvironments()).toEqual([])
      expect(await keptSharedHostEnvironmentIds()).toEqual(legacy ? null : new Set())
    }
  } finally {
    setSharedHosts(null)
    vi.unstubAllEnvs()
    rmSync(profile, { recursive: true, force: true })
  }
})

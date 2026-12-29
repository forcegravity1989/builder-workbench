import '../../../shared/remote-runtime/host-store/environment-store-worker-test-fixture'
import { getEnvironmentStorePath } from '../../../shared/remote-runtime/host-store/runtime-environment-store-records'
import {
  type ExecutionHostId,
  toRuntimeExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { readKnownRuntimeHostIds } from '../../ipc/runtime-environments/catalog/runtime-known-host-ids'
import { reconcileOrphanedRuntimeSessions } from '../../ipc/runtime-environments/catalog/runtime-environment-session-reconcile'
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
    const paired = toRuntimeExecutionHostId('paired-server')
    const gone = toRuntimeExecutionHostId('removed-server')
    writeFileSync(
      getEnvironmentStorePath(profile),
      JSON.stringify({ version: 1, environments: [{ id: 'paired-server', kind: 'future' }] })
    )
    // Even a valid, empty legacy file means Monica cannot prove which shared hosts were removed.
    for (const legacy of [null, '{"v":1,"shares":[],"declined":[]}', 'unreadable old data']) {
      setSharedHosts(null)
      if (legacy) {
        writeFileSync(join(profile, 'shared-bot-hosts.json'), legacy)
      }
      const waiting = sharedHostsReady()
      installMainProcessConnectorCloud(false)
      await waiting
      expect(installConnectorHost).not.toHaveBeenCalled()
      expect(listSharedHostEnvironments()).toEqual([])
      expect(await keptSharedHostEnvironmentIds()).toEqual(legacy ? null : new Set())
      const known = await readKnownRuntimeHostIds(profile)
      expect(known).toEqual(legacy ? null : new Set(['paired-server']))
      const sessions = new Set<ExecutionHostId>([paired, gone])
      reconcileOrphanedRuntimeSessions(
        {
          getWorkspaceSessionHostIds: () => [...sessions],
          removeWorkspaceSessionHost: (id) => {
            sessions.delete(id)
          }
        },
        known
      )
      expect([...sessions]).toEqual(legacy ? [paired, gone] : [paired])
    }
  } finally {
    setSharedHosts(null)
    vi.unstubAllEnvs()
    rmSync(profile, { recursive: true, force: true })
  }
})

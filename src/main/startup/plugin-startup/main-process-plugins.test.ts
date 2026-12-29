import { expect, it, vi } from 'vitest'
import { pluginHostVersion } from '../../../shared/plugins/installation/plugin-host-version'
import { satisfiesOrcaEngineRange } from '../../../shared/plugins/manifest/plugin-manifest-engine-range'
import type { DesktopCore } from '../../core-desktop/desktop-core'
import type { Store } from '../../persistence/loading-store/store'
import { initializeMainProcessPlugins } from './main-process-plugins'

const { marketplace, service, stop, versions } = vi.hoisted(() => ({
  marketplace: vi.fn(),
  service: vi.fn(),
  stop: new Error('stop before plugin activation'),
  versions: { upstreamVersion: '2.0.0', productVersion: '1.0.0' }
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => '.',
    getAppPath: () => '.',
    getVersion: () => versions.productVersion
  }
}))
vi.mock('../../updater/lifecycle/app-version-info', () => ({ getAppVersionInfo: () => versions }))
vi.mock('./lazy-plugin-marketplace-services', () => ({
  createLazyPluginMarketplaceServicesLoader: marketplace
}))
vi.mock('../../plugins/plugin-service', () => ({ PluginService: service }))
vi.mock('../../plugins/catalog/plugin-kill-list-service', () => ({
  PluginKillListService: class {
    initialize = vi.fn()
  }
}))
vi.mock('../../plugins/catalog/plugin-install-stats-service', () => ({
  PluginInstallStatsService: class {
    onChanged = vi.fn()
  }
}))
vi.mock('../../plugins/appearance/desktop-plugin-appearance', () => ({
  createDesktopPluginAppearance: vi.fn()
}))
vi.mock('../../plugins/appearance/plugin-editor-typography', () => ({
  bindPluginEditorTypography: vi.fn()
}))
vi.mock('../../plugins/bootstrap/plugin-bundled-bootstrap', () => ({
  bundledPluginRootForApp: vi.fn()
}))
vi.mock('../../plugins/workers/parent-process/plugin-host-process', () => ({
  resolvePluginHostEntryPath: vi.fn()
}))
vi.mock('../../plugins/panels/desktop-actions/plugin-frame-desktop-services', () => ({
  getPluginDesktopFrameServices: vi.fn()
}))
vi.mock('../../plugins/installation/plugin-team-install-policy', () => ({
  getRequiredTeamPlugins: vi.fn()
}))
vi.mock('../../plugins/runtime/plugin-runtime-binding', () => ({}))
vi.mock('../../plugins/view/plugin-view-desktop-binding', () => ({}))
vi.mock('../../agent-hooks/server/agent-hook-server', () => ({}))
vi.mock('../../orca-profiles/cloud-auth/active-team-capabilities', () => ({}))
vi.mock('../pty-startup/main-process-pty-startup', () => ({}))
vi.mock('../main-process-state', () => ({}))
vi.mock('./main-process-plugin-rpc', () => ({}))
vi.mock('./team-plugin-policy-reconciliation', () => ({}))

it('gates both marketplace and installed plugins against Orca when the product version is too old', async () => {
  service.mockImplementationOnce(function () {
    throw stop
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: initialization stops at the service constructor before either dependency is called.
  const core = { keybindings: {}, runtime: {} } as DesktopCore
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the store is only captured by callbacks before activation.
  const store = {} as Store
  await expect(initializeMainProcessPlugins(core, store)).rejects.toBe(stop)

  const enginesOrca = '>=2.0.0'
  expect(satisfiesOrcaEngineRange(pluginHostVersion(versions.productVersion), enginesOrca)).toBe(
    false
  )
  for (const consumer of [marketplace, service]) {
    const [{ hostVersion }] = consumer.mock.calls[0]
    expect(hostVersion).toBe(versions.upstreamVersion)
    expect(satisfiesOrcaEngineRange(hostVersion, enginesOrca)).toBe(true)
  }
})

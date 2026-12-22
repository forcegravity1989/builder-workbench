import { describe, expect, it, vi } from 'vitest'
import { buildSetupSettingsSections } from './settings-navigation-capability-sections'
import type { SettingsNavigationBuildOptions } from './settings-navigation-build-options'

const { isWorkbenchShell } = vi.hoisted(() => ({ isWorkbenchShell: vi.fn(() => true) }))
vi.mock('@/workbench/is-workbench-shell', () => ({ isWorkbenchShell }))

const desktop: SettingsNavigationBuildOptions = {
  isMac: false,
  isWindows: false,
  isLocalWindowsHost: false,
  worktreeCardStyleInSettings: false,
  isWebClient: false,
  botsEnabled: true,
  hostQueuesMessages: true,
  managedBrowserCreationEnabled: true,
  mobileEmulatorCreationEnabled: false,
  showWorkspaceCardLayout: false,
  floatingWorkspaceInSettings: false,
  floatingWorkspaceShortcutsActive: false,
  optInOnlyExperiments: { agentDashboard: true },
  isDev: false,
  isLinearConnected: false,
  repos: [],
  bots: []
}

describe('Internal account settings navigation', () => {
  it('routes both account searches to one Workbench desktop entry', () => {
    const sections = buildSetupSettingsSections(desktop)
    const ids = sections.map((section) => section.id)
    expect(ids).not.toContain('orca-account')
    expect(ids).not.toContain('w3-account')
    expect(ids).not.toContain('axodendron-account')
    const account = sections.find((section) => section.id === 'internal-accounts')
    expect(account?.group).toBe('setup')
    expect(account?.searchEntries).toMatchObject([
      { title: 'W3 账户', targetSectionId: 'internal-accounts-w3' },
      { title: '建木账户', targetSectionId: 'internal-accounts-axodendron' }
    ])
    expect(
      buildSetupSettingsSections({ ...desktop, isWebClient: true }).map((item) => item.id)
    ).not.toContain('internal-accounts')

    isWorkbenchShell.mockReturnValue(false)
    const orcaIds = buildSetupSettingsSections(desktop).map((item) => item.id)
    expect(orcaIds).toContain('orca-account')
    expect(orcaIds).not.toContain('internal-accounts')
  })
})

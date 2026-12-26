import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INTEGRATION_SETTING_TARGET_IDS } from './integrations-search'

const { openSettingsTargetMock, openSettingsPageMock } = vi.hoisted(() => ({
  openSettingsTargetMock: vi.fn(),
  openSettingsPageMock: vi.fn()
}))

vi.mock('@/store', () => ({
  useAppStore: {
    getState: () => ({
      openSettingsTarget: openSettingsTargetMock,
      openSettingsPage: openSettingsPageMock
    })
  }
}))

import {
  openW3AccountSettings,
  openWelinkIntegrationSettings
} from '@/workbench/open-w3-account-settings'
import {
  INTERNAL_ACCOUNTS_SECTION_ID,
  W3_ACCOUNT_ROW_ID
} from '@/workbench/internal-accounts/internal-account-settings'

describe('team auth settings navigation helpers (#1297)', () => {
  beforeEach(() => {
    openSettingsTargetMock.mockReset()
    openSettingsPageMock.mockReset()
  })

  it('openWelinkIntegrationSettings targets the integrations pane and WeLink section then opens Settings', () => {
    const callOrder: string[] = []
    openSettingsTargetMock.mockImplementation(() => callOrder.push('target'))
    openSettingsPageMock.mockImplementation(() => callOrder.push('open'))

    openWelinkIntegrationSettings()

    expect(openSettingsTargetMock).toHaveBeenCalledTimes(1)
    expect(openSettingsTargetMock).toHaveBeenCalledWith({
      pane: 'integrations',
      repoId: null,
      sectionId: INTEGRATION_SETTING_TARGET_IDS.welink
    })
    expect(openSettingsPageMock).toHaveBeenCalledTimes(1)
    expect(callOrder).toEqual(['target', 'open'])
  })

  it('openW3AccountSettings targets the W3 account section separately from welink-cli integrations', () => {
    openW3AccountSettings()

    expect(openSettingsTargetMock).toHaveBeenCalledWith({
      pane: INTERNAL_ACCOUNTS_SECTION_ID,
      repoId: null,
      sectionId: W3_ACCOUNT_ROW_ID
    })
    expect(openSettingsPageMock).toHaveBeenCalledTimes(1)
  })
})

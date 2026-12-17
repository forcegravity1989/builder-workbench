import { expect, it, vi } from 'vitest'
import { detectInstalledBrowsers } from '../../../browser/cookies/sources/browser-cookie-detection'
import { browserSessionRegistry } from '../../../browser/sessions/profiles/browser-session-registry'
import { importCookiesIntoRuntimeProfile } from './browser-profile-cookie-import'

vi.mock('../../../browser/sessions/profiles/browser-session-registry', () => ({
  browserSessionRegistry: { getProfile: vi.fn() }
}))

vi.mock('../../../browser/cookies/agent-approval/browser-cookie-agent-approval', () => ({
  requestAgentCookieApproval: vi.fn()
}))

vi.mock('../../../browser/cookies/sources/browser-cookie-detection', () => ({
  detectInstalledBrowsers: vi.fn().mockResolvedValue([])
}))

vi.mock('../../../browser/cookies/browser-cookie-import', () => ({
  importCookiesFromBrowser: vi.fn()
}))

it('treats an internal profile as missing for runtime cookie import', async () => {
  vi.mocked(browserSessionRegistry.getProfile).mockReturnValue({
    id: 'w3-profile',
    label: 'W3',
    scope: 'isolated',
    partition: 'persist:w3-profile',
    source: null,
    internal: true
  })

  await expect(
    importCookiesIntoRuntimeProfile({ profileId: 'w3-profile', browserFamily: 'chrome' }, 'runtime')
  ).resolves.toMatchObject({ ok: false, reasonCode: 'profileNotFound' })
  expect(detectInstalledBrowsers).not.toHaveBeenCalled()
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

const handleMock = vi.hoisted(() => vi.fn())

vi.mock('electron', () => ({
  app: { isPackaged: false },
  ipcMain: { handle: handleMock },
  shell: { openExternal: vi.fn() }
}))

import { registerMobileHandlers } from './mobile'

describe('shared host access', () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()

  beforeEach(() => {
    handlers.clear()
    handleMock.mockReset()
    handleMock.mockImplementation((name: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(name, handler)
    })
  })

  it('records a revoked runtime link', () => {
    const record = vi.fn()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the invoked IPC handler uses only the server methods mocked below.
    registerMobileHandlers({
      getDeviceRegistry: () => ({
        getDevice: () => ({ deviceId: 'runtime-1', name: '安迪', scope: 'runtime' })
      }),
      getRuntimeAccessAudit: () => ({ record }),
      projectShares: { revoke: vi.fn() },
      revokeRuntimeAccess: () => true
    } as never)
    expect(handlers.get('mobile:revokeRuntimeAccess')?.(null, { deviceId: 'runtime-1' })).toEqual({
      revoked: true
    })
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'runtime-1', method: 'access.revoke', result: 'allowed' })
    )
  })

  it('refuses legacy host-wide grants even for a connected member', () => {
    const setAccessMode = vi.fn()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the invoked IPC handler uses only the server methods mocked below.
    registerMobileHandlers({
      getDeviceRegistry: () => ({ setAccessMode }),
      getMobileSocketWiring: () => ({ isDeviceConnected: () => true })
    } as never)
    expect(
      handlers.get('mobile:setRuntimeAccessMode')?.(null, {
        deviceId: 'runtime-1',
        accessMode: 'full'
      })
    ).toEqual({ accessMode: null })
    expect(setAccessMode).not.toHaveBeenCalled()
  })

  it('lists team members and root links while excluding relayed devices', () => {
    const teamBinding = { teamGroupId: 'team-1', memberId: 'member-1' }
    const rows = [
      { deviceId: 'team-link', name: 'Team Link', teamBinding },
      {
        deviceId: 'member',
        name: 'Read Member',
        parentDeviceId: 'team-link',
        teamBinding,
        accessMode: 'team-read'
      },
      {
        deviceId: 'full-member',
        name: 'Full Member',
        parentDeviceId: 'team-link',
        teamBinding: { ...teamBinding, memberId: 'member-2' },
        accessMode: 'full'
      },
      { deviceId: 'desktop', name: 'Desktop Link' },
      {
        deviceId: 'browser',
        name: 'Relayed Browser',
        parentDeviceId: 'desktop',
        delegatedBrowser: true,
        phoneKey: 'browser-key'
      },
      {
        deviceId: 'phone',
        scope: 'mobile',
        name: 'Relayed Phone',
        parentDeviceId: 'desktop',
        phoneKey: 'phone-key'
      }
    ].map((row) => ({ scope: 'runtime', pairedAt: 1, lastSeenAt: 1, ...row }))
    const server = {
      getDeviceRegistry: () => ({ listDevices: () => rows }),
      getMobileSocketWiring: () => ({ isDeviceConnected: (id: string) => id === 'full-member' })
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the list handler runs and it reads just the registry and socket wiring above.
    registerMobileHandlers(server as never)
    const listGrants = handlers.get('mobile:listRuntimeAccessGrants')!
    const result = listGrants()
    expect(result).not.toHaveProperty('grants.0.parentDeviceId')
    expect(result).not.toHaveProperty('grants.3.parentDeviceId')
    expect(result).toMatchObject({
      grants: [
        { deviceId: 'team-link' },
        {
          deviceId: 'member',
          parentDeviceId: 'team-link',
          accessMode: 'team-read',
          connected: false
        },
        {
          deviceId: 'full-member',
          parentDeviceId: 'team-link',
          accessMode: 'team-read',
          connected: true
        },
        { deviceId: 'desktop' }
      ]
    })
  })
})

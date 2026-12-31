import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ruleCase } from '../../support/rule'

test(
  ...ruleCase(
    {
      id: 'M091-09',
      title: '升级后沿用原链接，甲保留完全访问，乙仍只读',
      scene: '旧版同一链接下已有两位成员，只有甲获准完全访问。',
      precondition:
        '使用旧版成员记录格式、临时目录和合成配对凭据。沿用原有注册表测试的内存密钥存储替身。',
      action: '首次加载旧数据，再重开登记表，用原链接和原成员账号查回两份授权',
      expected: '链接和两名成员仍各一条，成员编号、姓名、所属群及两种权限均与升级前一致。',
      conditions: ['members/upgrade'],
      scope:
        '只验主机登记表的读写迁移与按账号重新识别。未启动安装包、连接真实群、验证系统密钥存储或打开成员页。'
    },
    async () => {
      const { DeviceRegistry } =
        await import('../../../../src/main/runtime/rpc/server/pairing/device-registry')
      const { DEVICE_REGISTRY_FILENAME } =
        await import('../../../../src/main/runtime/rpc/server/pairing/mobile-pairing-files')
      const { effectiveRuntimeAccessMode } =
        await import('../../../../src/main/runtime/rpc/server/pairing/device-entry')
      const { setSecretStore, hasSecretStore, _resetSecretStoreForTests } =
        await import('../../../../src/shared/secure-storage/secret-store')
      expect(hasSecretStore()).toBe(false)
      const dir = test.info().outputPath('old-members')
      mkdirSync(dir)
      const file = join(dir, DEVICE_REGISTRY_FILENAME)
      const row = (memberId: string, name: string, accessMode: string) => ({
        deviceId: randomUUID(),
        scope: 'runtime',
        token: randomUUID(),
        name,
        accessMode,
        teamBinding: { teamGroupId: 'design', memberId },
        pairedAt: 1000,
        lastSeenAt: 2000
      })
      const parent = row('owner', '团队链接', 'team-read')
      const members = [row('alice', '成员甲', 'full'), row('bob', '成员乙', 'team-read')].map(
        (member) => ({ ...member, parentDeviceId: parent.deviceId })
      )
      writeFileSync(file, JSON.stringify([parent, ...members]), { flag: 'wx' })
      const previous = process.env.ORCA_PRODUCT_NAME
      process.env.ORCA_PRODUCT_NAME = 'Workbench'
      try {
        setSecretStore({
          isEncryptionAvailable: () => true,
          describeProtectionGap: () => null,
          describeSealing: () => ({ kind: 'os-keychain' }),
          encryptString: (value) => Buffer.from(Buffer.from(value).toReversed()),
          decryptString: (value) => Buffer.from(value.toReversed()).toString()
        })
        expect(new DeviceRegistry(dir).listDevices()).toHaveLength(3)
        expect(readFileSync(file, 'utf8')).not.toContain('"token":')
        const registry = new DeviceRegistry(dir)
        const link = registry.validateToken(parent.token)
        if (!link || link.deviceId !== parent.deviceId) {
          throw new Error('升级后无法识别原链接')
        }
        const results = members.map(({ name, deviceId, accessMode, teamBinding }) => {
          const actual = registry.resolveMemberDevice(link, {
            name,
            memberId: teamBinding.memberId
          })
          expect(actual).toMatchObject({
            deviceId,
            name,
            parentDeviceId: link.deviceId,
            teamBinding,
            accessMode
          })
          const mode = effectiveRuntimeAccessMode(actual)
          expect(mode).toBe(accessMode)
          return `${actual.name} ${mode}`
        })
        expect(registry.listDevices({ fresh: true })).toHaveLength(3)
        return `重开后原链接有效，登记仍为三条。按原账号查到 ${results.join('、')}，编号均未变化。`
      } finally {
        _resetSecretStoreForTests()
        if (previous === undefined) {
          delete process.env.ORCA_PRODUCT_NAME
        } else {
          process.env.ORCA_PRODUCT_NAME = previous
        }
      }
    }
  )
)

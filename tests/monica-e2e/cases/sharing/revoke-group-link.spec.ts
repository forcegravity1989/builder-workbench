import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { selectPairedRuntimeEnvironment } from '../../../e2e/app-fixtures/paired-client-runtime-environment'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { callEnvironment } from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import { evidence } from '../../support/evidence'
import { withLocalDesktop } from '../../support/local-desktop'
import { verifyRuntimeListener } from '../../support/loopback'
import { checkMode, grants, withMembers } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const before = '甲乙分别用不同群的链接只读接入，核对两条授权和同一份主机文件'
const restart = '乙保留未设置启动重连选项的原配对，重启后不点连接，核对自动连回'
const revoke = '撤销甲群整条链接，在原弹窗切回成员，再由乙读取主机新内容'
const key = 'M091/revoke/link'
const second = { memberId: 'second-group-client', name: '独立群成员乙' }

test.use({ trace: 'off' })
test(
  'M091-05 · 撤销一个群的共享链接，原弹窗移除该群成员，另一群仍能读文件',
  {
    annotation: [
      ...pointNotes(
        'M091',
        { 'revoke/link': [before, revoke] },
        {
          M085: { 'resume/legacy': [before, restart] }
        }
      ),
      { type: '环境', description: '本机三进程' },
      { type: '场景', description: '在链接页撤销第一群授权，核对两个群的原有成员和连接。' },
      {
        type: '前提',
        description: 'Windows 三份隔离配置，两条仅回环可用的团队链接，两个临时测试身份。'
      },
      {
        type: '范围',
        description:
          '乙沿用未保存重连选项的记录，模拟旧记录字段缺失。未安装旧版，未验真实群账号或物理双机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const host = pair.host.page
    const relativePath = 'two-groups.txt'
    const file = join(projects.A, relativePath)
    writeFileSync(file, '原始标记', { flag: 'wx' })
    await withLocalDesktop(info, async (other) => {
      info.setTimeout(420000)
      writeFileSync(
        join(other.userDataDir, 'workbench-team-identity.json'),
        JSON.stringify(second),
        {
          flag: 'wx'
        }
      )
      await other.restart()
      await verifyRuntimeListener(other.userDataDir, other.pid)
      await withMembers(pair, projects.A, async ({ first, list, dialog }) => {
        const group = 'monica-e2e-second'
        const offer = await host.evaluate(async (teamGroupId) => {
          const link = await window.api.mobile.getRuntimePairingUrl({
            name: '独立群链接',
            address: '127.0.0.1',
            reach: 'this-computer',
            accessMode: 'team-read',
            teamBinding: { teamGroupId, memberId: 'local-owner' },
            rotate: true
          })
          if (!link.available || new URL(link.endpoint).hostname !== '127.0.0.1') {
            throw new Error('未能生成第二群的回环链接')
          }
          return {
            parent: link.deviceId,
            code: link.pairingUrl,
            port: Number(new URL(link.endpoint).port)
          }
        }, group)
        try {
          expect(offer.parent === first.parent).toBe(false)
          await verifyRuntimeListener(pair.host.userDataDir, pair.host.pid, offer.port)
          const id = await selectPairedRuntimeEnvironment(other.page, {
            name: '第二群主机',
            pairingUrl: offer.code,
            reusedProfile: false
          }).catch(() => {
            throw new Error('乙未能通过第二群连接测试主机')
          })
          const rows = await grants(host)
          const member = rows.find((row) => row.parentDeviceId === offer.parent)
          if (
            !member ||
            member.teamBinding?.teamGroupId !== group ||
            member.teamBinding.memberId !== second.memberId ||
            member.name !== second.name
          ) {
            throw new Error('未找到第二群对应的成员授权')
          }
          const read = async (page: typeof host, selector: string, content: string) => {
            const result = await callEnvironment(page, selector, 'files.read', {
              worktree: `id:${first.tree}`,
              relativePath
            })
            expect(result).toMatchObject({ content })
          }
          const checkSecond = async () => {
            const current = await grants(host)
            expect(current.some((g) => g.deviceId === offer.parent && !g.parentDeviceId)).toBe(true)
            expect(
              current.some(
                (g) =>
                  g.deviceId === member.deviceId &&
                  g.parentDeviceId === offer.parent &&
                  g.accessMode === 'team-read' &&
                  g.connected
              )
            ).toBe(true)
          }
          const proof = await evidence(host, info)
          try {
            await proof.check(
              before,
              '两位只读成员各属一条链接，均能读到原始标记。',
              list,
              async () => {
                expect(rows.length).toBe(4)
                const initial = await other.page.evaluate(async () =>
                  (await window.api.runtimeEnvironments.list()).map((r) => ({
                    id: r.id,
                    hasPreference: r.reconnectOnLaunch !== undefined
                  }))
                )
                expect(initial).toEqual([{ id, hasPreference: false }])
                await checkMode(pair, first, 'team-read')
                await checkSecond()
                await read(pair.guest.page, first.target.environmentId, '原始标记')
                await read(other.page, id, '原始标记')
                await host.keyboard.press('Escape')
                await expect(dialog).toBeHidden()
                await host
                  .locator('[data-settings-section="share-computer"]')
                  .getByRole('button', { name: /^(管理|Manage)$/ })
                  .click()
                for (const name of [first.name, second.name]) {
                  await expect(list.getByLabel(name, { exact: true })).toBeVisible()
                }
                return '两条父链接各有一份只读成员授权，甲乙均读到原始标记。'
              },
              [key, 'M085/resume/legacy']
            )
            await proof.check(
              restart,
              '新进程自动连接原主机，主机确认乙在线，乙读取重启期间更新的内容，仍只有一条原配对。',
              list.getByLabel(second.name, { exact: true }),
              async () => {
                const pid = other.pid
                await other.restart(async () => {
                  await expect
                    .poll(
                      async () =>
                        (await grants(host)).find((r) => r.deviceId === member.deviceId)?.connected
                    )
                    .toBe(false)
                  writeFileSync(file, '乙重启期间更新')
                })
                expect(other.pid).not.toBe(pid)
                await expect
                  .poll(
                    () =>
                      other.page.evaluate(async () =>
                        (await window.api.runtimeEnvironments.getStatusSnapshots())
                          .filter((s) => s.transport === 'ready' && s.verification === 'verified')
                          .map((s) => [s.environmentId, s.status?.pairedDeviceId])
                      ),
                    { timeout: 30000 }
                  )
                  .toEqual([[id, member.deviceId]])
                await checkSecond()
                expect(
                  await other.page.evaluate(async () =>
                    (await window.api.runtimeEnvironments.list()).map((r) => r.id)
                  )
                ).toEqual([id])
                await read(other.page, id, '乙重启期间更新')
                return '乙退出后原授权显示离线。重启未手动连接，自动恢复原配对和设备，读取到新标记。'
              },
              ['M085/resume/legacy']
            )
            await proof.check(
              revoke,
              '甲群链接与甲的授权均消失且甲已断开。乙仍在成员页，原连接可读新标记。',
              list,
              async () => {
                await list.getByRole('button', { name: /^(链接|Links)$/ }).click()
                await expect(list.getByRole('button', { name: /^(撤销 |Revoke )/ })).toHaveCount(2)
                await list.getByRole('button', { name: /^(撤销 |Revoke )只读访客测试$/ }).click()
                await expect(list.getByText('独立群链接', { exact: true })).toBeVisible()
                await list.getByRole('button', { name: /^(成员|Members)$/ }).click()
                await expect(list.getByLabel(first.name, { exact: true })).toHaveCount(0)
                await expect(list.getByLabel(second.name, { exact: true })).toBeVisible()
                await expect.poll(async () => (await grants(host)).length).toBe(2)
                await checkSecond()
                await expect
                  .poll(
                    () =>
                      pair.guest.page.evaluate(
                        async (selector) =>
                          (await window.api.runtimeEnvironments.getStatusSnapshots()).some(
                            (s) => s.environmentId === selector && s.transport === 'ready'
                          ),
                        first.target.environmentId
                      ),
                    { timeout: 30000 }
                  )
                  .toBe(false)
                writeFileSync(file, '甲群链接已撤销')
                await read(other.page, id, '甲群链接已撤销')
                return '仅保留乙的原链接和成员，甲连接已断开。乙从原工作树读到撤销后的新标记。'
              },
              [key]
            )
          } finally {
            await proof.close()
          }
        } finally {
          await host.evaluate(
            (deviceId) => window.api.mobile.revokeRuntimeAccess({ deviceId }),
            offer.parent
          )
        }
      })
    })
  }
)

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { selectPairedRuntimeEnvironment } from '../../e2e/app-fixtures/paired-client-runtime-environment'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import type { LocalDesktop } from './local-desktop'
import { verifyRuntimeListener } from './loopback'
import {
  enter,
  explanation,
  hostName,
  label,
  prepare,
  type Pair,
  type Target
} from './read-only-pair'
import { handleStatusNotice } from './status-notice'

const group = 'monica-e2e-local'
const owner = { teamGroupId: group, memberId: 'local-owner' }
const alice = { name: '临时成员甲', memberId: 'local-first' }
const bob = { name: '临时成员乙', memberId: 'local-second' }
export type Member = {
  name: string
  memberId: string
  target: Target
  tree: string
  parent: string
}
type Controls = { first: Member; second?: Member; list: Locator; dialog: Locator }

export const grants = (page: Page) =>
  page.evaluate(async () => (await window.api.mobile.listRuntimeAccessGrants()).grants)

// Load only synthetic member names into a fresh, unpaired test profile. No directory lookup.
async function identify(guest: LocalDesktop, identity: typeof alice) {
  await verifyRuntimeListener(guest.userDataDir, guest.pid)
  expect(
    await guest.page.evaluate(async () => (await window.api.runtimeEnvironments.list()).length)
  ).toBe(0)
  writeFileSync(join(guest.userDataDir, 'workbench-team-identity.json'), JSON.stringify(identity), {
    flag: 'wx'
  })
  await guest.restart()
  await verifyRuntimeListener(guest.userDataDir, guest.pid)
  expect(
    await guest.page.evaluate(async () => (await window.api.runtimeEnvironments.list()).length)
  ).toBe(0)
}

async function visit(pair: Pair, parent: Target, identity: typeof alice) {
  const { host, guest } = pair
  const rows = (await grants(host.page)).filter(
    (g) => g.parentDeviceId === parent.deviceId && g.teamBinding?.memberId === identity.memberId
  )
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    name: identity.name,
    teamBinding: { teamGroupId: group },
    connected: true,
    accessMode: 'team-read'
  })
  const target = { ...parent, deviceId: rows[0].deviceId }
  const tree = await enter(pair, target, parent.deviceId)
  await expect(explanation(guest.page)).toBeVisible()
  await label(guest.page).getByRole('button').click()
  await expect(explanation(guest.page)).toBeHidden()
  return { ...identity, target, tree, parent: parent.deviceId }
}

export async function checkMode(pair: Pair, member: Member, mode: 'team-read' | 'full') {
  await expect
    .poll(async () => {
      const record = (await grants(pair.host.page)).find(
        (g) => g.deviceId === member.target.deviceId
      )
      return (
        record?.connected &&
        record.parentDeviceId === member.parent &&
        record.teamBinding?.memberId === member.memberId &&
        record.accessMode
      )
    })
    .toBe(mode)
  await expect
    .poll(
      () =>
        pair.guest.page.evaluate(async ({ environmentId, deviceId }) => {
          const api = window.api.runtimeEnvironments
          const row = (await api.getStatusSnapshots()).find(
            (s) => s.environmentId === environmentId
          )
          return (
            row?.transport === 'ready' &&
            row.verification === 'verified' &&
            row.status?.pairedDeviceId === deviceId &&
            row.status.accessMode
          )
        }, member.target),
      { timeout: 40000 }
    )
    .toBe(mode)
}

async function clear(host: Page, parent: string) {
  const failures: unknown[] = []
  try {
    for (const grant of await grants(host)) {
      if (grant.parentDeviceId === parent && grant.accessMode === 'full') {
        const result = await host.evaluate(
          (deviceId) =>
            window.api.mobile.setRuntimeAccessMode({ deviceId, accessMode: 'team-read' }),
          grant.deviceId
        )
        expect(result.accessMode).toBe('team-read')
      }
    }
  } catch (error) {
    failures.push(error)
  }
  try {
    await host.evaluate((deviceId) => window.api.mobile.revokeRuntimeAccess({ deviceId }), parent)
    await expect.poll(async () => (await grants(host)).length).toBe(0)
  } catch (error) {
    failures.push(error)
  }
  if (failures.length) {
    throw new AggregateError(failures, '回收本机测试成员授权失败')
  }
}

export async function withMembers(
  pair: Pair,
  project: string,
  run: (controls: Controls) => Promise<void>,
  peer?: LocalDesktop
) {
  const { host, guest } = pair
  const desktops = peer ? [host, guest, peer] : [host, guest]
  expect(new Set(desktops.map((d) => d.userDataDir)).size).toBe(desktops.length)
  await identify(guest, alice)
  if (peer) {
    await identify(peer, bob)
  }
  expect(new Set(desktops.map((d) => d.pid)).size).toBe(desktops.length)
  let issued: string | undefined
  const failures: unknown[] = []
  try {
    const parent = await prepare(pair, project, owner, (id) => {
      issued = id
    })
    const first = await visit(pair, parent, alice)
    let second: Member | undefined
    if (peer) {
      await verifyRuntimeListener(host.userDataDir, host.pid, parent.port)
      const url = await host.page.evaluate(
        async (deviceId) =>
          (await window.api.mobile.getRuntimeAccessLinkUrl({ deviceId })).pairingUrl,
        parent.deviceId
      )
      if (!url) {
        throw new Error('未取到本次本机团队链接')
      }
      const environmentId = await selectPairedRuntimeEnvironment(peer.page, {
        name: hostName,
        pairingUrl: url,
        reusedProfile: false
      }).catch(() => {
        throw new Error('乙未连上本机测试主机')
      })
      second = await visit({ host, guest: peer }, { ...parent, environmentId }, bob)
      expect(second.target.deviceId !== first.target.deviceId).toBe(true)
    }
    expect((await grants(host.page)).length).toBe(desktops.length)
    await handleStatusNotice(host.page)
    await host.page.evaluate(() => {
      const state = window.__store!.getState()
      state.openSettingsTarget({ pane: 'servers', repoId: null })
      state.openSettingsPage()
    })
    await host.page
      .locator('[data-settings-section="share-computer"]')
      .getByRole('button', { name: /^(管理|Manage)$/ })
      .click()
    const dialog = host.page.getByRole('dialog', { name: /^(共享此电脑|Share this computer)$/ })
    const list = dialog
      .getByRole('heading', { name: /^(我分享出去的链接|Shared links)$/ })
      .locator('../..')
    await expect(list.getByLabel(first.name, { exact: true })).toBeVisible()
    await run({ first, second, list, dialog })
  } catch (error) {
    failures.push(error)
  } finally {
    if (issued) {
      await clear(host.page, issued).catch((error: unknown) => failures.push(error))
    }
  }
  if (failures.length === 1) {
    throw failures[0]
  }
  if (failures.length) {
    throw new AggregateError(failures, '成员验收与回收失败，首项为原始错误')
  }
}

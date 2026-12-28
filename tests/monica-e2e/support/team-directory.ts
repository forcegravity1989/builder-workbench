import type { Page } from '@playwright/test'
import type { ElectronApplication } from '@stablyai/playwright-test'
import type { TeamCollaborationApi } from '../../../src/preload/api/team-collaboration-api'
import { expect } from '../../e2e/app-fixtures/workbench-app'

export const groups = [
  { groupId: '101', spaceId: '501', name: '研发组', ownerName: '甲', memberCount: 12 },
  { groupId: '102', spaceId: '502', name: '交付组', ownerName: '乙', memberCount: 23 },
  { groupId: '103', spaceId: '503', name: '研发组', ownerName: '丙', memberCount: 34 },
  { groupId: '104', spaceId: '504', name: '审阅组', ownerName: '丁', memberCount: 45 },
  { groupId: '105', spaceId: '505', name: '审阅组', ownerName: '戊', memberCount: 56 }
]
type Group = (typeof groups)[number]

// Each test owns a fresh Electron process. Stub only the service boundary, as in
// workbench-version-overview-fixture. No renderer binding, cache or selection is seeded.
export async function prepareTeams(app: ElectronApplication, page: Page, failures: Group[] = []) {
  const service = await app.evaluateHandle(
    ({ ipcMain }, { rows, failed }) => {
      const state = { failed, submissions: [] as string[], writes: 0 }
      function install<T>(channel: string, respond: (args: T) => unknown) {
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel, (_event, args: T) => respond(args))
      }
      install('w3Account:status', () => ({ state: 'unconfigured' }))
      install('preflight:check', () => ({
        git: { installed: true },
        gh: { installed: false },
        glab: { installed: false }
      }))
      install('teamCollaboration:listGroupSpaces', () => ({
        ok: true,
        truncated: false,
        spaces: rows.map(({ name, spaceId, ownerName, memberCount }) => ({
          name,
          spaceId,
          ownerName,
          memberCount
        }))
      }))
      install('teamCollaboration:resolveGroupSpace', ({ spaceId }: { spaceId: string }) => {
        const group = rows.find((row) => row.spaceId === spaceId)
        return group
          ? { ok: true, groupId: group.groupId, spaceId }
          : { ok: false, reason: 'not-a-group-space' }
      })
      const read: TeamCollaborationApi['readDirectory'] = async ({
        groupId,
        spaceId,
        switching,
        memberSessionId
      }) => {
        const group = rows.find((row) => row.groupId === groupId && row.spaceId === spaceId)
        if (!group) {
          throw new Error('群与空间不匹配')
        }
        if (switching && memberSessionId) {
          state.submissions.push(groupId)
        }
        if (state.failed.includes(groupId)) {
          throw new Error('HTTP 429')
        }
        return {
          currentMemberId: `fixture-member-${groupId}`,
          fileId: `version-${spaceId}`,
          directory: {
            schema_version: 1,
            team_group_id: groupId,
            team_space_id: spaceId,
            identity_source: 'welink-cli',
            projects: [],
            hosts: [
              {
                member_id: `fixture-member-${groupId}`,
                name: `成员${group.ownerName}`,
                identity_source: 'welink-cli',
                orca_endpoint: `fixture-${groupId}`
              }
            ]
          }
        }
      }
      install('teamCollaboration:readDirectory', read)
      install('teamCollaboration:syncHosts', () => ({ added: 0, updated: 0, failed: 0 }))
      install('teamCollaboration:resolveMemberName', () => undefined)
      install('teamCollaboration:writeDirectory', () => {
        state.writes++
        throw new Error('只读样本')
      })
      return state
    },
    { rows: groups, failed: failures.map((g) => g.groupId) }
  )

  async function bindings(expected: Group[]) {
    const saved = await page.evaluate(() => {
      const primary = {
        groupId: localStorage.getItem('bw:team-group-id'),
        spaceId: localStorage.getItem('bw:team-space-id'),
        name: localStorage.getItem('bw:team-name')
      }
      const other = JSON.parse(localStorage.getItem('bw:team-bindings') ?? '[]')
      return Object.values(primary).some(Boolean) ? [primary, ...other] : other
    })
    expect(saved).toEqual(
      expected.map(({ groupId, spaceId, name }) => ({ groupId, spaceId, name }))
    )
    return saved.map((g: Group) => g.groupId).join('、')
  }
  await bindings([])
  await page.getByRole('button', { name: '项目墙', exact: true }).click()
  const trigger = page.locator('[data-workbench-team-settings]')
  await trigger.click()
  const dialog = page.locator('[role=dialog][aria-busy]')
  const combo = dialog.locator('button[role=combobox]')
  const search = page.getByPlaceholder('搜索群名称')
  const option = (group: Group) =>
    page.getByRole('option').filter({ hasText: `群主 ${group.ownerName}` })
  const submit = dialog.getByRole('button', { name: '绑定团队', exact: true })
  const close = dialog.getByRole('button', { name: '关闭团队设置' })
  const address = dialog.getByRole('textbox', { name: /的 Orca 地址/ })
  const item = (group: Group) =>
    page
      .getByRole('menuitem')
      .filter({ hasText: group.name })
      .filter({ hasText: group.name === '研发组' ? `群 ID ${group.groupId}` : group.name })
  async function selected(expected: Group[]) {
    const lines = dialog.locator('form p').filter({ hasText: '群空间 ID' })
    await expect(lines).toHaveCount(expected.length)
    for (const group of expected) {
      await expect(
        lines.filter({ hasText: `群 ID ${group.groupId} · 群空间 ID ${group.spaceId}` })
      ).toBeVisible()
    }
    return (await lines.allInnerTexts()).join('，')
  }
  async function multi(list: Group[]) {
    await combo.click()
    for (const [index, group] of list.entries()) {
      await search.fill(group.name)
      await expect(page.getByRole('option')).toHaveCount(
        groups.filter((g) => g.name === group.name).length
      )
      await option(group).click()
      await expect(combo).toHaveText(`已选择 ${index + 1} 个群`)
    }
    await search.press('Escape')
    await expect(search).toBeHidden()
    return selected(list)
  }
  async function detail(group: Group) {
    await expect(dialog.getByText(group.name, { exact: true })).toBeVisible()
    await expect(dialog.locator('dl dd')).toHaveText([group.groupId, group.spaceId])
    const rows = dialog.getByRole('table', { name: '成员与主机' }).locator('tbody tr')
    await expect(rows).toHaveCount(1)
    const member = `成员${group.ownerName}`
    await expect(rows.getByText(member, { exact: true })).toBeVisible()
    await expect(
      rows.locator('div[title]').filter({ has: page.getByText(member, { exact: true }) })
    ).toHaveAttribute('title', `fixture-member-${group.groupId}`)
    const endpoint = rows.getByRole('textbox', { name: `${member} 的 Orca 地址`, exact: true })
    await expect(endpoint).toHaveValue(`fixture-${group.groupId}`)
    return `${await dialog.locator('dl').innerText()}，${member}的主机 ${await endpoint.inputValue()}`
  }
  async function attemptAdded(group: Group) {
    const row = option(group)
    await expect(row).toHaveAttribute('aria-disabled', 'true')
    await expect(row).toBeInViewport({ ratio: 1 })
    const box = await row.boundingBox()
    if (!box) {
      throw new Error('未定位到已添加群')
    }
    // Disabled options can have pointer-events:none. Confirm the trusted click
    // landed inside this row's bounds in the open list, without forcing selection.
    const click = await row.evaluateHandle((element) => {
      const result = { received: false }
      const list = element.closest('[role=listbox]')
      list?.addEventListener(
        'click',
        (event) => {
          const bounds = element.getBoundingClientRect()
          result.received =
            event.isTrusted &&
            event instanceof MouseEvent &&
            event.clientX >= bounds.left &&
            event.clientX < bounds.right &&
            event.clientY >= bounds.top &&
            event.clientY < bounds.bottom
        },
        { capture: true, once: true }
      )
      return result
    })
    try {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      expect((await click.jsonValue()).received).toBe(true)
    } finally {
      await click.dispose()
    }
    await expect(search).toBeVisible()
    await selected([])
    await expect(combo).toHaveText('选择 WeLink 群')
    await expect(submit).toBeDisabled()
  }
  async function submitted(expected: Group[]) {
    const observed = await service.jsonValue()
    expect(observed.writes).toBe(0)
    expect(observed.submissions).toEqual(expected.map((group) => group.groupId))
    return observed.submissions.join('、')
  }
  return {
    trigger,
    dialog,
    combo,
    search,
    option,
    submit,
    close,
    address,
    item,
    selected,
    attemptAdded,
    multi,
    detail,
    bindings,
    submitted,
    recover: () =>
      service.evaluate((state) => {
        state.failed = []
      })
  }
}

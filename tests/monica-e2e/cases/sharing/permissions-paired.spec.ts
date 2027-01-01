import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { callEnvironment } from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { withLocalDesktop } from '../../support/local-desktop'
import { checkMode, grants, withMembers, type Member } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { test, label, hostName, type Pair } from '../../support/read-only-pair'
import { checkRemoteParent, remoteProject } from './remote-project-location'

const grant = '主人在线给甲完全访问'
const restore = '主人把甲改回只读'
const initial = '两人首次连入后查看只读权限和主机文件'
const revoke = '在成员页只撤销甲的设备，再由乙读取主机新内容'
const count = '对照甲乙的授权记录再查看链接页'
const offline = '甲乙离线后查看乙的完全访问选项'
const reduce = '离线时把甲改回只读再让两人重连'
const full = /^(完全访问|Full access)$/i
const read = /^(只读|Read-only)$/i
const memberRow = (list: Locator, member: Member) => list.getByLabel(member.name, { exact: true })

const stages = ['首次只读', '在线升权后', '在线收权后']
const addActions = stages.map((stage) => `${stage}从项目墙添加项目，查看可用主机`)
const cloneActions = stages.map((stage) => `${stage}选择从 URL 克隆，核对目标主机`)

const skillActions = stages.map((stage) => `${stage}从技能库打开管理安装并查看可选主机`)
const accountActions = stages.map((stage) => `${stage}在设置中查看 AI 提供商账户的主机`)

async function checkAdmission(
  page: Page,
  proof: Awaited<ReturnType<typeof evidence>>,
  stage: number,
  pair: Pair
) {
  const fullAccess = stage === 1
  const open = page.locator('[data-workbench-onboard]')
  const add = page.getByRole('dialog', { name: /^(添加项目|Add a project)$/i })
  const selector = add.getByRole('combobox')
  const local = /^(本地 Windows|此计算机|本机|此电脑|Local Windows|This computer)$/i
  const option = page.getByRole('option').filter({ has: page.getByText(hostName, { exact: true }) })
  const startClone = add.getByRole('button', { name: /从 URL 克隆|Clone from URL/i })
  const clone = page
    .getByRole('dialog')
    .filter({ has: page.getByPlaceholder('https://github.com/user/repo.git') })
  await proof.check(
    addActions[stage],
    fullAccess
      ? '本机仍可选，切到原共享主机后显示它的名称。'
      : '能选本机，主机列表中没有只读远端。',
    add,
    async () => {
      await page.getByRole('button', { name: '项目墙', exact: true }).click()
      await open.click()
      await expect(selector).toBeEnabled()
      await selector.click()
      const here = page.getByRole('option').filter({ has: page.getByText(local) })
      await expect(here).toBeEnabled()
      if (fullAccess) {
        await expect(option).toBeEnabled()
        await option.click()
        await expect(selector).toContainText(hostName)
      } else {
        await expect(option).toHaveCount(0)
        await here.click()
        await expect(selector.getByText(local)).toBeVisible()
      }
      await expect(startClone).toBeEnabled()
      return `添加项目的当前主机为${await selector.innerText()}`
    },
    ['M091/picker/add']
  )
  await proof.check(
    cloneActions[stage],
    fullAccess
      ? '远端名称出现在克隆说明中，未预填本机路径。'
      : '克隆使用本机推荐目录，不指向只读主机。',
    clone,
    async () => {
      await startClone.click()
      const parent = clone.getByRole('textbox', { name: /^(父文件夹|Parent folder)$/i })
      await expect(parent).toBeVisible()
      if (fullAccess) {
        await expect(clone).toContainText(hostName)
        await expect(parent).toHaveValue('')
        return '克隆窗口显示原共享主机，父文件夹为空。'
      }
      const localParent = await page.evaluate(() =>
        window.api.repos.getDefaultCreateProjectParent()
      )
      expect(localParent).toBeTruthy()
      await expect(parent).toHaveValue(localParent)
      await expect(clone).not.toContainText(hostName)
      return '克隆父目录与访客本机的推荐目录相同，窗口未指向只读主机。'
    },
    ['M091/picker/clone']
  )
  await page.keyboard.press('Escape')
  await expect(clone).toBeHidden()
  if (await add.isVisible()) {
    await page.keyboard.press('Escape')
  }
  await expect(add).toBeHidden()
  if (fullAccess) {
    await checkRemoteParent(pair, proof)
  }
  await page.getByRole('button', { name: '关闭项目墙', exact: true }).click()
  await expect(open).toBeHidden()
  const sidebar = page.locator('[data-settings-sidebar]')
  const accounts = sidebar.getByText(/^(AI 提供商账户|AI Provider Accounts)$/i)
  const picker = page.getByRole('combobox', { name: /^(主机|Host)$/i })
  await proof.check(
    accountActions[stage],
    fullAccess
      ? '可以从本机切到原共享主机。'
      : '其他设置仍能看到远端，账户页只剩本机，不显示主机选择器。',
    fullAccess ? picker : accounts,
    async () => {
      await page
        .getByRole('navigation', { name: 'Monica 导航' })
        .getByRole('button', { name: /^(设置|Settings)$/i })
        .click()
      await sidebar.getByRole('button', { name: /^(实验性|Experimental)$/i }).click()
      await expect(
        page.getByRole('switch', { name: /^(切换应用栏|Toggle app rail)$/i })
      ).toBeVisible()
      await picker.click()
      await expect(option).toBeEnabled()
      await page.keyboard.press('Escape')
      await expect(option).toBeHidden()
      await accounts.click()
      await expect(page.locator('[data-settings-section="accounts"]')).toBeVisible()
      if (!fullAccess) {
        await expect(picker).toHaveCount(0)
        return '同一远端在实验性设置可选，账户页没有主机切换入口。'
      }
      await picker.click()
      await expect(page.getByRole('option').filter({ has: page.getByText(local) })).toBeEnabled()
      await option.click()
      await expect(picker).toContainText(hostName)
      return `账户页已选中${await picker.innerText()}`
    },
    ['M091/picker/account']
  )
  const installs = page.getByRole('dialog', {
    name: /由 (Orca|Monica) 安装|Installed by (Orca|Monica)/i
  })
  const machines = installs.getByRole('combobox')
  await proof.check(
    skillActions[stage],
    fullAccess ? '管理安装可以从本机切换到原共享主机。' : '管理安装只显示本机结果，没有只读目标。',
    installs,
    async () => {
      await sidebar.getByText(/^(技能|Skills)$/i).click()
      const bar = page.locator('[data-rail-page-header]').filter({
        has: page.getByRole('heading', { name: /^(技能|Skills)$/i })
      })
      await bar.locator('[data-rail-page-more]').click()
      await page.getByRole('menuitem', { name: /^(管理安装|Manage installs)$/i }).click()
      const empty = installs.getByText(
        /尚未在此计算机上安装任何技能|has not installed any skills on this machine yet/i
      )
      await expect(empty).toBeVisible()
      if (!fullAccess) {
        await expect(machines).toHaveCount(0)
        await expect(installs).not.toContainText(hostName)
        return '管理安装加载完成，当前没有已安装的技能，不显示主机切换。'
      }
      await expect(machines).toContainText(local)
      await machines.click()
      await expect(option).toBeEnabled()
      await option.click()
      await expect(machines).toContainText(hostName)
      await expect(empty).toBeVisible()
      return `管理安装已选中${await machines.innerText()}。`
    },
    ['M091/picker/skills']
  )
  if (fullAccess) {
    await machines.click()
    await page
      .getByRole('option')
      .filter({ has: page.getByText(local) })
      .click()
    await expect(machines).toContainText(local)
  }
  await page.keyboard.press('Escape')
  await expect(installs).toBeHidden()
  await sidebar.getByRole('button', { name: /^(返回应用|Back to app)$/i }).click()
  await expect(sidebar).toBeHidden()
  const skip = page.getByRole('button', { name: '跳过导览', exact: true })
  if (await skip.isVisible()) {
    await skip.click()
  }
  await page
    .getByRole('navigation', { name: 'Monica 导航' })
    .getByRole('button', { name: '版本工作区', exact: true })
    .click()
  await expect(page.locator('[data-worktree-sidebar-container]')).toBeVisible()
}

test.use({ trace: 'off' })
test(
  'M089-02 · 在线升降权后，只读标识与添加、克隆、账户和技能安装管理页的可选主机同步变化',
  {
    annotation: [
      ...pointNotes(
        'M089',
        { 'status/grant': grant, 'status/revoke': restore },
        {
          M003: { 'project/remote': remoteProject },
          M091: {
            'picker/add': addActions,
            'picker/clone': cloneActions,
            'picker/account': accountActions,
            'picker/skills': skillActions
          }
        }
      ),
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          'Windows 隔离主机、访客各一份临时配置。访客加载本机测试成员名并通过回环链接打开团队工作区。'
      },
      {
        type: '场景',
        description:
          '主人从共享此电脑修改在线成员权限，成员核对原工作区底栏，再查看添加、克隆、新建项目、账户及技能安装管理的可选主机。'
      },
      {
        type: '范围',
        description:
          '使用隔离配置比较两端新建项目位置，不验正式包安装目录冲突，仅验技能的管理安装窗口，不打开分享链接安装预览，不修改账户，不提交添加或克隆，不验真实群目录和跨机传输。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    await withMembers(pair, projects.A, async ({ first, list }) => {
      const page = pair.guest.page
      const proof = await evidence(page, info)
      const row = memberRow(list, first)
      const watch = await page.evaluateHandle((id) => {
        const state = {
          interruptions: 0,
          stop: window.api.runtimeEnvironments.onStatusChanged((s) => {
            if (s.environmentId === id && (s.retired || s.transport !== 'ready')) {
              state.interruptions++
            }
          })
        }
        return state
      }, first.target.environmentId)
      try {
        await checkMode(pair, first, 'team-read')
        await checkAdmission(page, proof, 0, pair)
        await expect(label(page).locator('span')).toHaveText(hostName, { timeout: 35000 })
        for (const enabled of [true, false]) {
          await proof.check(
            enabled ? grant : restore,
            enabled
              ? '两端确认甲已获完全访问，原工作区只读标识消失。'
              : '两端确认甲只读，底栏原主机名旁恢复只读标识。',
            enabled ? page.locator('body') : label(page),
            async () => {
              await row.getByText(enabled ? full : read).click()
              await checkMode(pair, first, enabled ? 'full' : 'team-read')
              if (enabled) {
                await expect(label(page)).toHaveCount(0, { timeout: 35000 })
              } else {
                await expect(label(page).locator('span')).toHaveText(hostName, { timeout: 35000 })
                await expect(label(page).getByRole('button')).toHaveText(read)
              }
              expect(await page.evaluate(() => window.__store!.getState().activeWorktreeId)).toBe(
                first.tree
              )
              expect(await watch.evaluate((w) => w.interruptions)).toBe(0)
              return enabled
                ? '甲保持在线且工作树未变，两端为完全访问，原标识已移除。'
                : '甲保持在线且工作树未变，两端为只读，原主机名和只读标识已恢复。'
            },
            [enabled ? 'M089/status/grant' : 'M089/status/revoke']
          )
          await checkAdmission(page, proof, enabled ? 1 : 2, pair)
          expect(await watch.evaluate((w) => w.interruptions)).toBe(0)
        }
      } finally {
        await watch.evaluate((w) => w.stop())
        await proof.close()
      }
    })
  }
)

async function three(
  pair: Pair,
  project: string,
  info: TestInfo,
  run: (state: {
    a: Member
    b: Member
    other: Pair
    list: Locator
    dialog: Locator
    proof: Awaited<ReturnType<typeof evidence>>
  }) => Promise<void>
) {
  await withLocalDesktop(info, async (peer) => {
    info.setTimeout(420000)
    await withMembers(
      pair,
      project,
      async ({ first: a, second: b, list, dialog }) => {
        if (!b) {
          throw new Error('未找到本机第二名测试成员')
        }
        const proof = await evidence(pair.host.page, info)
        try {
          await run({ a, b, list, dialog, proof, other: { host: pair.host, guest: peer } })
        } finally {
          await proof.close()
        }
      },
      peer
    )
  })
}

const prerequisites = [
  { type: '环境', description: '本机三进程' },
  {
    type: '前提',
    description:
      'Windows 三份独立临时配置。主机发一条仅本机可用的团队链接。甲乙用不同测试身份连入，各自核对只读和主机项目。'
  },
  {
    type: '范围',
    description:
      '只验同一回环链接下的临时成员。未验另一群、整条链接撤销、旧版升级、真实群身份、物理双机或终端输入。'
  }
]
async function connection(page: Page, member: Member, connect: boolean) {
  await page.evaluate(
    async ({ selector, connect }) => {
      const api = window.api.runtimeEnvironments
      if (connect) {
        const result = await api.connect({ selector })
        if (!result.ok) {
          throw new Error('未能重连原主机')
        }
      } else {
        await api.disconnect({ selector })
      }
    },
    { selector: member.target.environmentId, connect }
  )
}

test(
  'M091-01 · 两人首次连接均只读，离线只能降权，重连后撤销甲不影响乙',
  {
    annotation: [
      ...pointNotes('M091', {
        'live/initial': initial,
        'revoke/device': revoke,
        'members/count': count,
        'live/offline': offline,
        'live/reduce': reduce
      }),
      ...prerequisites,
      {
        type: '场景',
        description:
          '只给甲完全访问，核对两名成员和一条链接。两人断开后检查乙不能升权，给甲降权再重连，最后撤销甲，乙继续读主机文件。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    await three(pair, projects.A, info, async ({ a, b, list, dialog, proof, other }) => {
      const first = memberRow(list, a)
      const second = memberRow(list, b)
      const host = pair.host.page
      const saved = async (connected: boolean, mode: 'team-read' | 'full') => {
        const records = await grants(host)
        return (
          records.length === 3 &&
          [a, b].every((m, i) =>
            records.some(
              (r) =>
                r.deviceId === m.target.deviceId &&
                r.parentDeviceId === a.parent &&
                r.name === m.name &&
                r.teamBinding?.memberId === m.memberId &&
                r.connected === connected &&
                r.accessMode === (i ? 'team-read' : mode)
            )
          )
        )
      }
      const relativePath = 'member-check.txt'
      const file = join(projects.A, relativePath)
      const readMarker = async (page: Page, member: Member) => {
        const result = await callEnvironment(page, member.target.environmentId, 'files.read', {
          worktree: `id:${member.tree}`,
          relativePath
        })
        expect(result).toMatchObject({ content: readFileSync(file, 'utf8') })
      }
      await proof.check(
        initial,
        '甲乙首次连入均只读，可以读取主机文件，尚未发生手动改权。',
        list,
        async () => {
          writeFileSync(file, '首次接入', { flag: 'wx' })
          expect(await saved(true, 'team-read')).toBe(true)
          for (const [client, member] of [
            [pair, a],
            [other, b]
          ] as const) {
            await checkMode(client, member, 'team-read')
            await expect(label(client.guest.page).getByRole('button')).toHaveText(read)
            await expect(memberRow(list, member).getByText(read)).toHaveAttribute(
              'data-state',
              'on'
            )
            await readMarker(client.guest.page, member)
          }
          const edits = await host.evaluate(async () => {
            const { entries } = await window.api.mobile.listRuntimeAccessAudit()
            return entries.filter((e) =>
              ['access.grant.full', 'access.restore.readonly'].includes(e.method)
            ).length
          })
          expect(edits).toBe(0)
          return '主机和两位访客均显示只读，甲乙都读到「首次接入」，改权记录为零。'
        },
        ['M091/live/initial']
      )
      await proof.check(
        count,
        '只有甲获完全访问，甲乙属于同一条链接，链接页和弹窗都仅计一条。',
        list,
        async () => {
          await first.getByText(full).click()
          await checkMode(pair, a, 'full')
          await checkMode(other, b, 'team-read')
          expect(await saved(true, 'full')).toBe(true)
          await expect(first.getByText(full)).toHaveAttribute('data-state', 'on')
          await expect(second.getByText(read)).toHaveAttribute('data-state', 'on')
          await list.getByRole('button', { name: /^(链接|Links)$/ }).click()
          await expect(dialog.getByText(/^(1 个有效链接|1 active link)$/)).toBeVisible()
          await expect(list.getByRole('button', { name: /^(撤销 |Revoke )/ })).toHaveCount(1)
          await expect(list.getByText('只读访客测试', { exact: true })).toBeVisible()
          return '主机两份成员授权指向同一父链接，甲完全访问、乙只读，弹窗计数和链接列表均为一条。'
        },
        ['M091/members/count']
      )
      await proof.check(
        offline,
        '两人离线，乙不能升权，选项说明需在线，原授权不变。',
        second,
        async () => {
          await connection(pair.guest.page, a, false)
          await connection(other.guest.page, b, false)
          await expect.poll(() => saved(false, 'full'), { timeout: 20000 }).toBe(true)
          await list.getByRole('button', { name: /^(成员|Members)$/ }).click()
          await list.getByRole('button', { name: /^(刷新共享访问|Refresh shared access)$/ }).click()
          for (const row of [first, second]) {
            await expect(row.locator('..')).toContainText(/最后使用|Last used/)
          }
          await expect(second.getByText(full)).toBeDisabled()
          await expect(second.getByText(full)).toHaveAttribute(
            'title',
            /成员在线时才能授予完全访问|Full access can only be given to a connected member/
          )
          expect(await saved(false, 'full')).toBe(true)
          await second.scrollIntoViewIfNeeded()
          return '两行均显示最后使用时间，乙升权按钮禁用且说明仅在线可授予，原权限未变。'
        },
        ['M091/live/offline']
      )
      await proof.check(
        reduce,
        '离线降权成功，按原成员编号读回均只读，两端重连后仍只读。',
        list,
        async () => {
          await first.getByText(read).click()
          await expect.poll(() => saved(false, 'team-read')).toBe(true)
          await connection(pair.guest.page, a, true)
          await connection(other.guest.page, b, true)
          await checkMode(pair, a, 'team-read')
          await checkMode(other, b, 'team-read')
          expect(await saved(true, 'team-read')).toBe(true)
          await list.getByRole('button', { name: /^(刷新共享访问|Refresh shared access)$/ }).click()
          for (const row of [first, second]) {
            await expect(row.locator('..')).toContainText(/已连接|Connected/)
            await expect(row.getByText(read)).toHaveAttribute('data-state', 'on')
          }
          return '离线时已读回两份只读授权。原连接重连后两位访客和主机记录均确认只读。'
        },
        ['M091/live/reduce']
      )
      await proof.check(
        revoke,
        '甲获完全访问后被撤销，旧设备消失，重连时新设备只读。原链接保留，乙未断开且能读到新内容。',
        list,
        async () => {
          const watchConnection = (page: Page, member: Member) =>
            page.evaluateHandle((id) => {
              const probe = {
                interruptions: 0,
                stop: window.api.runtimeEnvironments.onStatusChanged((s) => {
                  if (s.environmentId === id && (s.retired || s.transport !== 'ready')) {
                    probe.interruptions++
                  }
                })
              }
              return probe
            }, member.target.environmentId)
          const watch = await watchConnection(other.guest.page, b)
          try {
            await first.getByText(full).click()
            await checkMode(pair, a, 'full')
            const old = await watchConnection(pair.guest.page, a)
            await list
              .getByRole('button', { name: new RegExp(`^(撤销 |Revoke )${a.name}$`) })
              .click()
            await expect
              .poll(async () => (await grants(host)).some((r) => r.deviceId === a.target.deviceId))
              .toBe(false)
            await expect(second.getByText(read)).toHaveAttribute('data-state', 'on')
            await expect.poll(() => old.evaluate((w) => w.interruptions)).toBeGreaterThan(0)
            await old.evaluate((w) => w.stop())
            await connection(pair.guest.page, a, true)
            const renewed = (await grants(host)).find((r) => r.teamBinding?.memberId === a.memberId)
            expect(renewed?.deviceId).toBeTruthy()
            expect(renewed?.deviceId).not.toBe(a.target.deviceId)
            await checkMode(
              pair,
              { ...a, target: { ...a.target, deviceId: renewed!.deviceId } },
              'team-read'
            )
            await checkMode(other, b, 'team-read')
            writeFileSync(file, '甲已撤销')
            await readMarker(other.guest.page, b)
            const records = await grants(host)
            expect(records.length).toBe(3)
            expect(records.some((r) => r.deviceId === a.parent)).toBe(true)
            expect(records.some((r) => r.deviceId === a.target.deviceId)).toBe(false)
            expect(records.find((r) => r.deviceId === b.target.deviceId)).toMatchObject({
              parentDeviceId: a.parent,
              connected: true,
              accessMode: 'team-read',
              teamBinding: { memberId: b.memberId }
            })
            expect(await watch.evaluate((w) => w.interruptions)).toBe(0)
            return '甲原设备已删除，旧会话先断开，显式重连后新设备只读，乙未掉线并读到「甲已撤销」。'
          } finally {
            await watch.evaluate((w) => w.stop())
            await watch.dispose()
          }
        },
        ['M091/revoke/device']
      )
    })
  }
)

test(
  'M091-02 · 临时授权仅甲能写，收权后两人只能读，日志中只有甲的两次改权',
  {
    annotation: [
      ...pointNotes('M091', ['audit']),
      ...prerequisites,
      {
        type: '场景',
        description:
          '主人只调整甲的权限，两人通过原连接读写同一份临时文件，对照主机磁盘、拒绝记录和两次改权时间。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    await three(pair, projects.A, info, async ({ a, b, list, dialog, proof, other }) => {
      const host = pair.host.page
      const actions = [
        { mode: 'full', button: full, method: 'access.grant.full', text: '授予完全访问' },
        { mode: 'team-read', button: read, method: 'access.restore.readonly', text: '恢复只读' }
      ] as const
      const row = memberRow(list, a)
      const times: { start: number; end: number }[] = []
      const relativePath = 'member-access-check.txt'
      const file = join(projects.A, relativePath)
      writeFileSync(file, '原始内容', { flag: 'wx' })
      const clients = [
        { page: pair.guest.page, member: a },
        { page: other.guest.page, member: b }
      ]
      // Repeated denials for the same device and method are coalesced for a minute.
      const audited = new Set<string>()
      async function checkFileAccess(granted: boolean) {
        const expected = '甲获授权后写入'
        expect(readFileSync(file, 'utf8')).toBe(granted ? '原始内容' : expected)
        for (const { page, member } of clients) {
          const allowed = granted && member === a
          const response = await page.evaluate(
            async ({ selector, worktree, relativePath, content }) => {
              const reply = await window.api.runtimeEnvironments.call({
                selector,
                method: 'files.write',
                // The selected runtime owns this temporary repository on its local disk.
                params: { worktree, relativePath, content, expectedExecutionHostId: 'local' }
              })
              return { id: reply.id, status: reply.ok ? 'saved' : reply.error.code }
            },
            {
              selector: member.target.environmentId,
              worktree: `id:${member.tree}`,
              relativePath,
              content: allowed ? expected : `${member.name}只读写入尝试`
            }
          )
          expect(response.status, member.name).toBe(allowed ? 'saved' : 'forbidden')
          if (!allowed && !audited.has(member.target.deviceId)) {
            await expect
              .poll(() =>
                host.evaluate(
                  async ({ requestId, deviceId, memberId }) => {
                    // Match the exact RPC instead of comparing guest/renderer time to host log time.
                    const { entries } = await window.api.mobile.listRuntimeAccessAudit()
                    return entries
                      .filter(
                        (e) =>
                          e.requestId === requestId &&
                          e.deviceId === deviceId &&
                          e.memberId === memberId &&
                          e.method === 'files.write'
                      )
                      .map((e) => [e.accessMode, e.result])
                  },
                  {
                    requestId: response.id,
                    deviceId: member.target.deviceId,
                    memberId: member.memberId
                  }
                )
              )
              .toEqual([['team-read', 'denied']])
            audited.add(member.target.deviceId)
          }
          expect(readFileSync(file, 'utf8')).toBe(expected)
        }
        for (const { page, member } of clients) {
          const readBack = await callEnvironment(page, member.target.environmentId, 'files.read', {
            worktree: `id:${member.tree}`,
            relativePath
          })
          expect(readBack).toMatchObject({ content: expected })
        }
        return granted
          ? '主机保存甲的内容，乙的写入被主机只读拒绝，两人均读到甲的新内容。'
          : '主机拒绝甲乙的写入，磁盘未变，两人仍能读到甲此前写入的内容。'
      }
      for (const action of actions) {
        await proof.check(
          `在甲的成员行${action.text}`,
          '主机与甲读回对应权限，乙仍只读。',
          row,
          async () => {
            const start = await host.evaluate(() => Date.now())
            await row.getByText(action.button).click()
            await checkMode(pair, a, action.mode)
            await checkMode(other, b, 'team-read')
            await expect(row.getByText(action.button)).toHaveAttribute('data-state', 'on')
            times.push({ start, end: await host.evaluate(() => Date.now()) })
            return `主机与甲确认${action.text}，乙保持只读。`
          }
        )
        const granted = action.mode === 'full'
        await proof.check(
          granted ? '升权后甲乙依次写入并读回同一份主机文件' : '收权后甲乙再次写入并读回原文件',
          granted
            ? '只有甲写入成功，乙被主机只读拒绝，两人均能读到新内容。'
            : '主机分别拒绝甲乙的写入，两人均能读到原文，主机文件保持不变。',
          list,
          () => checkFileAccess(granted)
        )
      }
      const section = dialog
        .getByRole('heading', { name: /^(共享主机访问日志|Shared host access log)$/ })
        .locator('../../..')
      const rows = section.locator('.max-h-64 > div').filter({ hasText: /授予完全访问|恢复只读/ })
      await proof.check(
        '在访问日志中搜索甲并对照两次操作',
        '主机仅有甲的两次权限变化，时间落在操作区间，恢复在上，两次均已允许。',
        rows.first().locator('..'),
        async () => {
          const changes = () =>
            host.evaluate(async () => {
              const { entries } = await window.api.mobile.listRuntimeAccessAudit()
              return entries.filter((e) =>
                ['access.grant.full', 'access.restore.readonly'].includes(e.method)
              )
            })
          await expect.poll(async () => (await changes()).length).toBe(2)
          const entries = await changes()
          expect(entries).toHaveLength(2)
          expect(entries[0].at).toBeGreaterThan(entries[1].at)
          await section
            .getByRole('textbox', { name: /^(搜索设备或操作|Search device or action)$/ })
            .fill(a.name)
          await section
            .getByRole('button', {
              name: /^(刷新共享主机访问日志|Refresh shared host access log)$/
            })
            .click()
          await expect(rows).toHaveCount(2)
          for (const [index, entry] of entries.entries()) {
            const i = 1 - index
            expect(entry).toMatchObject({
              method: actions[i].method,
              accessMode: actions[i].mode,
              deviceId: a.target.deviceId,
              deviceName: a.name,
              memberId: a.memberId,
              result: 'allowed'
            })
            expect(entry.at).toBeGreaterThanOrEqual(times[i].start)
            expect(entry.at).toBeLessThanOrEqual(times[i].end)
            const visible = rows.nth(index)
            await expect(visible.getByText(actions[i].text, { exact: true })).toBeVisible()
            await expect(visible.getByText(/^(已允许|Allowed)$/)).toBeVisible()
            const detail = visible.locator(':scope > div > div:nth-child(2)')
            const possible = await host.evaluate(
              ({ name, at }) =>
                ['zh-CN', 'en-US', undefined].map(
                  (locale) => `${name} · ${new Date(at).toLocaleString(locale)}`
                ),
              { name: a.name, at: entry.at }
            )
            expect(possible).toContain((await detail.innerText()).trim())
          }
          await rows.first().scrollIntoViewIfNeeded()
          return '主机只记录甲的两次改权，均已允许，时间符合操作区间。页面恢复只读在上，授予完全访问在下，乙没有改权记录。'
        }
      )
    })
  }
)

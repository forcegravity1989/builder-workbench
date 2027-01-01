import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test as base } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { withRestart, type RestartShell } from '../../support/restart'
import { installGroupService, groups } from '../../support/team-directory'

const test = base.extend<{ shell: RestartShell }>({
  shell: async ({ browserName }, use, info) => {
    expect(browserName).toBe('chromium')
    await withRestart(info, use, 'empty')
  },
  workbenchPage: async ({ shell }, provide) => provide(shell.page)
})

async function wizard(shell: RestartShell, team: boolean) {
  const page = shell.page
  const modal = page.locator('[data-onboarding-modal]')
  await expect(modal).toBeVisible({ timeout: 30000 })
  const service = await installGroupService(shell.app)
  const state = await shell.app.evaluateHandle(({ ipcMain, app }, connected) => {
    if (app.isPackaged || !process.env.ORCA_E2E_USER_DATA_DIR) {
      throw new Error('必须使用临时工作树配置')
    }
    const status = { gh: false, codehub: false, welink: connected }
    ipcMain.removeHandler('preflight:check')
    ipcMain.handle('preflight:check', () => ({
      git: { installed: true },
      glab: { installed: false, authenticated: false },
      ...Object.fromEntries(
        Object.entries(status).map(([key, authenticated]) => [
          key,
          { installed: true, authenticated }
        ])
      )
    }))
    ipcMain.removeHandler('w3Account:status')
    ipcMain.handle('w3Account:status', () => ({
      state: 'signed-in',
      identity: null,
      sessionProfileId: 'demo',
      sessionPartition: 'persist:demo'
    }))
    // Keep the generated startup request observable without mounting a shell or launching a real login.
    ipcMain.removeHandler('app:getFloatingTerminalCwd')
    ipcMain.handle('app:getFloatingTerminalCwd', () => '')
    ipcMain.removeHandler('pty:spawn')
    ipcMain.handle('pty:spawn', () => {
      throw new Error('不允许启动真实终端')
    })
    return status
  }, team)
  const refresh = async () => {
    await expect
      .poll(() => page.evaluate(() => window.__store!.getState().preflightStatusLoading))
      .toBe(false)
    await page.evaluate(() => window.__store!.getState().refreshPreflightStatus({ force: true }))
  }
  await refresh()
  const heading = modal.getByRole('heading', { level: 1 })
  const next = modal.locator('footer').getByRole('button', { name: /^(继续|Continue)/i })
  await modal.getByRole('radio', { name: /^(终端|Terminal)(?:\s|$)/i }).click()
  const target = team ? /^团队设置$/ : /^(连接集成|Connect integrations)$/i
  for (let i = 0; i < 9 && !target.test((await heading.innerText()).trim()); i++) {
    const before = await heading.innerText()
    await next.click()
    await expect(heading).not.toHaveText(before)
    await expect(heading).toHaveText(/\S/)
  }
  await expect(heading).toHaveText(target)
  return { modal, state, service, refresh }
}

const commands = [
  ['github', 'gh', 'GitHub', 'gh auth login'],
  ['codehub', 'codehub', 'CodeHub', 'codehub-cli auth login --all'],
  ['welink', 'welink', 'WeLink', 'welink-cli auth login']
] as const
const commandStep = (name: string) => `点击 ${name} 登录，对照待执行命令和复查状态`
test(
  'M008-01 · 初始设置点击登录后自动安排对应命令，只更新该工具状态',
  {
    annotation: [
      ...pointNotes('M008', { 'wizard/queue': commands.map(([, , name]) => commandStep(name)) }),
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '全新引导配置，三种工具均模拟已安装未认证。' },
      { type: '场景', description: '首装依次点击三种工具的登录并复查状态。' },
      {
        type: '范围',
        description: '读取自动启动队列，阻止终端挂载，模拟认证复查。不运行命令或完成真实授权。'
      }
    ]
  },
  async ({ shell }, info) => {
    const { page } = shell
    const { modal, state, refresh } = await wizard(shell, false)
    const proof = await evidence(page, info)
    try {
      const row = (name: string) => modal.getByRole('heading', { name, exact: true }).locator('..')
      const pending = () =>
        page.evaluate(() =>
          Object.values(window.__store!.getState().pendingStartupByTabId).map(
            (item) => item.command
          )
        )
      await expect(row('GitHub').getByText(/^(（可选）|\(optional\))$/i)).toBeVisible()
      for (const [i, [, key, name, command]] of commands.entries()) {
        const block = row(name).locator('../../..')
        await proof.check(
          commandStep(name),
          `无需回车便安排 ${command}，复查后只有该工具从需要登录变为已连接。`,
          row(name),
          async () => {
            await expect(row(name)).toContainText(/需要登录|Sign in needed/i)
            expect(await pending()).toEqual([])
            await block.getByRole('button', { name: /^(登录|Sign in)$/i }).click()
            await expect.poll(pending).toEqual([command])
            await state.evaluate((status, tool) => {
              status[tool] = true
            }, key)
            await refresh()
            for (const [j, [, , other]] of commands.entries()) {
              await expect(row(other)).toContainText(
                j <= i ? /已连接|Connected/i : /需要登录|Sign in needed/i
              )
            }
            await expect.poll(pending).toEqual([])
            return `${command} 已自动排入启动队列，复查后状态一致，队列清空。`
          },
          ['M008/wizard/queue']
        )
      }
    } finally {
      await proof.close()
    }
  }
)

for (const bind of [false, true]) {
  const action = bind ? '绑定已选群再进入工作区' : '先尝试进入工作区，再取消选择并进入'
  const key = bind ? 'workspace/bound' : 'workspace/cancelled'
  test(
    `${bind ? 'M007-03' : 'M007-02'} · ${action}`,
    {
      annotation: [
        ...pointNotes('M007', { [key]: action }),
        { type: '环境', description: '本机工作树' },
        { type: '前提', description: '空白配置，模拟 W3、WeLink 已登录，使用隔离群目录。' },
        { type: '场景', description: '初始设置中已选择一个群，尚未确认绑定。' },
        {
          type: '范围',
          description: '核对真实选择、进入结果和本地绑定，不访问内网或修改真实团队。'
        }
      ]
    },
    async ({ shell }, info) => {
      const { page } = shell
      const { modal, service } = await wizard(shell, true)
      const proof = await evidence(page, info)
      try {
        const group = groups[1]
        const combo = modal.locator('button[role=combobox]')
        await combo.click()
        const search = page.getByPlaceholder('搜索群名称')
        await search.fill(group.name)
        await page
          .getByRole('option')
          .filter({ hasText: `群主 ${group.ownerName}` })
          .click()
        await expect(combo).toHaveText('已选择 1 个群')
        await search.press('Escape')
        const enter = modal.locator('footer').getByRole('button', { name: /^去工作区/ })
        await proof.check(
          action,
          '直接进入工作区，绑定结果符合选择，不自动开终端或聊天。',
          page.locator('[data-contextual-tour-panel="workbench-workspace"]'),
          async () => {
            if (bind) {
              await modal.getByRole('button', { name: '绑定团队', exact: true }).click()
              await expect(modal.getByRole('list', { name: '已绑定的团队' })).toContainText(
                group.name
              )
            } else {
              await enter.click()
              await expect(modal).toContainText('请先绑定已选的群，或取消选择后再去工作区。')
              await modal.getByRole('button', { name: '取消选择', exact: true }).click()
            }
            await enter.click()
            await expect(modal).toBeHidden()
            await expect(
              page.locator('[data-contextual-tour-panel="workbench-workspace"]')
            ).toBeVisible()
            const result = await page.evaluate(() => {
              const store = window.__store!.getState()
              return {
                group: localStorage.getItem('bw:team-group-id'),
                space: localStorage.getItem('bw:team-space-id'),
                terminals: Object.values(store.tabsByWorktree).flat().length,
                chats: Object.values(store.unifiedTabsByWorktree)
                  .flat()
                  .filter((tab) => tab.contentType === 'agent-session').length
              }
            })
            expect(result).toEqual({
              group: bind ? group.groupId : null,
              space: bind ? group.spaceId : null,
              terminals: 0,
              chats: 0
            })
            expect(await service.evaluate((s) => s.submissions)).toEqual(
              bind ? [group.groupId] : []
            )
            return `${
              bind ? '只提交所选群，绑定已保存。' : '未处理时已阻止进入，取消后未提交。'
            }工作区引导出现，终端和聊天均为零。`
          },
          [`M007/${key}`]
        )
      } finally {
        await proof.close()
      }
    }
  )
}

import type { PairedServerListItem } from '../../../../src/shared/rpc-contract/paired-server-asks-params'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { handleStatusNotice } from '../../support/status-notice'

const limited = '对照普通电脑，查看只有任务权限的电脑和共享助手'
const select = '给未接单的那台同名电脑开启文件权限，重开设置'
const disable = '关闭待更新电脑的接单许可，重开设置'

test(
  'M208-13 · 同名电脑的权限各自保存，功能受限的电脑不能多开权限',
  {
    annotation: [
      ...pointNotes('M208', {
        'permissions/partial': limited,
        'permissions/separate': select,
        'permissions/unsupported': disable
      }),
      {
        type: '场景',
        description: '管理员在设置里只给其中一台同名电脑发文件，并收回旧电脑的接单权限。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '隔离桌面有两台同名电脑，另有只能接单的电脑、共享助手和需更新的电脑。'
      },
      {
        type: '范围',
        description:
          '使用测试配对记录，检查真实设置界面及发出的修改对象。未连接外部电脑，不验主机落盘。'
      }
    ]
  },
  async ({ electronApp, workbenchPage: page }, info) => {
    await handleStatusNotice(page)
    const record = (
      id: string,
      serverName: string,
      extra: Partial<PairedServerListItem> = {}
    ): PairedServerListItem => ({
      environmentId: id,
      serverName,
      serverKey: `key-${id}`,
      access: 'dismissed',
      supported: true,
      ...extra
    })
    const servers = [
      record('alpha', '构建机', { access: 'allowed', fileAccess: 'dismissed' }),
      record('beta', '构建机', { fileAccess: 'dismissed' }),
      record('limited', '测试机'),
      record('assistant', '协作机', { sharedAgentName: '记录助手', fileAccess: 'allowed' }),
      record('old', '旧电脑', { supported: false, access: 'allowed', fileAccess: 'allowed' })
    ]
    // 如同 compact 用例，只替换当前隔离桌面的两项配对读写，保留设置页的分行、定位和提交逻辑。
    const fixture = await electronApp.evaluateHandle(({ ipcMain }, rows) => {
      type Change = { environmentId: string; allowed: boolean; files?: boolean }
      type Call = { method: string; params: Change }
      if (!('_invokeHandlers' in ipcMain) || !(ipcMain._invokeHandlers instanceof Map)) {
        throw new Error('无法读取测试应用的调用入口')
      }
      const handlers: Map<string, (ev: unknown, request: Call) => unknown> = ipcMain._invokeHandlers
      const call = handlers.get('runtime:call')
      if (!call) {
        throw new Error('找不到测试应用的运行时入口')
      }
      const state: { writes: Change[]; reads: number } = { writes: [], reads: 0 }
      handlers.set('runtime:call', (ev, r) => {
        if (r.method === 'pairedServerAsks.servers') {
          state.reads++
          return { ok: true, result: { servers: rows } }
        }
        if (r.method !== 'pairedServerAsks.setServerAccess') {
          return call(ev, r)
        }
        const row = rows.find((item) => item.environmentId === r.params.environmentId)
        if (!row) {
          throw new Error('找不到指定配对')
        }
        state.writes.push(r.params)
        row[r.params.files ? 'fileAccess' : 'access'] = r.params.allowed ? 'allowed' : 'dismissed'
        return { ok: true, result: {} }
      })
      return { state, restore: () => handlers.set('runtime:call', call) }
    }, servers)
    const proof = await evidence(page, info)
    const section = page
      .getByRole('heading', { name: /跨电脑 Bot 协作|Bot collaboration between computers/i })
      .locator('xpath=ancestor::section[1]')
    const row = (name: string) =>
      section.locator('[data-inset-row]').filter({ has: page.getByTitle(name, { exact: true }) })
    const twins = row('构建机')
    const tasks = (line: typeof twins) =>
      line.getByRole('switch', { name: /接受来自 .* 的 Bot 任务|Accept Bot tasks from/i })
    const files = (line: typeof twins) =>
      line.getByRole('switch', { name: /向 .* 发送文件|Send files to/i })
    const twin = (on: boolean) =>
      twins.filter({
        has: page.getByRole('switch', {
          name: /接受来自 .* 的 Bot 任务|Accept Bot tasks from/i,
          checked: on
        })
      })
    const open = async () => {
      const n = await fixture.evaluate((f) => f.state.reads)
      await page.evaluate(() => {
        const state = window.__store!.getState()
        state.openSettingsTarget({ pane: 'bots', repoId: null })
        state.openSettingsPage()
      })
      await expect.poll(() => fixture.evaluate((f) => f.state.reads)).toBeGreaterThan(n)
      await expect(twins).toHaveCount(2)
      await twins.first().scrollIntoViewIfNeeded()
    }
    const writes: { environmentId: string; allowed: boolean; files?: boolean }[] = [
      { environmentId: 'beta', allowed: true, files: true }
    ]
    const reopen = async () => {
      await expect.poll(() => fixture.evaluate((f) => f.state.writes)).toEqual(writes)
      await page
        .locator('[data-settings-sidebar]')
        .getByRole('button', { name: /^(返回应用|Back to app)$/i })
        .click()
      await expect(section).toBeHidden()
      await open()
    }
    const confirmTwins = async () => {
      for (const on of [false, true]) {
        await expect(twin(on)).toHaveCount(1)
        await expect(tasks(twin(on))).toHaveAttribute('aria-checked', String(on))
        await expect(files(twin(on))).toHaveAttribute('aria-checked', String(!on))
      }
    }
    try {
      await proof.check(
        limited,
        '两行的任务开关与普通电脑对齐，文件列均为横线，仍能辨认共享助手。',
        section,
        async () => {
          await open()
          const mid = async (el: typeof twins) => {
            const box = await el.boundingBox()
            if (!box) {
              throw new Error('未显示接收任务开关')
            }
            return box.x + box.width / 2
          }
          const axis = await mid(tasks(twins.first()))
          for (const name of ['测试机', '协作机']) {
            await expect(row(name).getByRole('switch')).toHaveCount(1)
            await expect(tasks(row(name))).toBeEnabled()
            await expect(row(name).getByText('—', { exact: true })).toBeVisible()
            expect(Math.abs((await mid(tasks(row(name)))) - axis)).toBeLessThan(5)
          }
          await expect(row('协作机').getByText(/记录助手/)).toBeVisible()
          return '两行各有一个任务开关，文件列均显示横线。协作机显示记录助手。'
        },
        ['M208/permissions/partial']
      )
      await proof.check(
        select,
        '只改第二台电脑的文件许可，两台电脑的任务许可均不变。',
        section,
        async () => {
          await expect(files(twin(true))).toHaveAttribute('aria-checked', 'false')
          await expect(files(twin(false))).toHaveAttribute('aria-checked', 'false')
          await files(twin(false)).click()
          await reopen()
          await confirmTwins()
          return '只收到未接单电脑的文件授权请求。重开后两台电脑分别只接单、只发文件。'
        },
        ['M208/permissions/separate']
      )
      await proof.check(
        disable,
        '旧电脑仍提示更新，接单开关关闭后禁用，文件仍获准。',
        section,
        async () => {
          const old = row('旧电脑')
          await expect(tasks(old)).toHaveAttribute('aria-checked', 'true')
          await expect(files(old)).toHaveAttribute('aria-checked', 'true')
          await expect(old.getByText(/更新|Update/i)).toBeVisible()
          await tasks(old).click()
          writes.push({ environmentId: 'old', allowed: false })
          await reopen()
          await expect(old.getByText(/更新|Update/i)).toBeVisible()
          await expect(tasks(old)).toHaveAttribute('aria-checked', 'false')
          await expect(tasks(old)).toBeDisabled()
          await expect(files(old)).toHaveAttribute('aria-checked', 'true')
          await confirmTwins()
          return '旧电脑只撤销接单，更新提示仍在，接单无法重开。文件与另外两台电脑的授权未变。'
        },
        ['M208/permissions/unsupported']
      )
    } finally {
      await fixture.evaluate((f) => {
        f.restore()
      })
      await fixture.dispose()
      await proof.close()
    }
  }
)

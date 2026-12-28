import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, member, discovery } from '../../support/discovery'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

test.use({ trace: 'off' })
function notes(
  paths: Record<string, string | string[]>,
  scenario: string,
  setup: string,
  limit: string
) {
  return {
    annotation: [
      ...pointNotes('M088', paths),
      { type: '场景', description: scenario },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: `隔离桌面重新加载，启动同步和浮窗自动读取使用预载的两群目录。设备均为回环探针。${setup}`
      },
      {
        type: '范围',
        description: `核对原生主机登记和浮窗。未访问真实群、未重启主进程、未验证直连地址手动修复。${limit}`
      }
    ]
  }
}
const start = '加载工作台，浮窗打开前读取已保存设备'
const both = '打开主机浮窗并依次查看全部、研发组和交付组'
const replace = '交付组改为同事的第二台电脑，再打开浮窗'
test(
  'M088-01 · 跨群合并同一台设备，同事的另一台电脑独立显示，本机不列入',
  notes(
    {
      'discover/same': both,
      'discover/self': both,
      'discover/second': replace,
      'discover/offline': [start, both, replace]
    },
    '先在两群发布相同设备，再替换交付组中的设备。',
    '两群都登记访客本机和周青。',
    '回环探针统计收到的连接，不包含跨机连通性。'
  ),
  async ({ workbenchPage: page, electronApp, equipment }, info) => {
    const { first, second, own } = equipment
    const one = member(first)
    const ui = await discovery(electronApp, page, equipment, [[one], [one]])
    const proof = await evidence(page, info)
    function offline() {
      expect([first.connections(), second.connections(), own.connections()]).toEqual([0, 0, 0])
    }
    try {
      await proof.check(
        start,
        '只登记周青的第一台设备，默认不连接。',
        ui.trigger,
        async () => {
          await ui.startup()
          expect(ui.read()).toEqual([
            expect.objectContaining({
              device: 'first',
              owner: 'abc123',
              endpoint: first.endpoint,
              held: true,
              access: 'team-read'
            })
          ])
          offline()
          return '原生登记只有第一台设备，禁止启动重连，三个探针的连接计数都为零。'
        },
        ['M088/discover/offline']
      )
      const [saved] = ui.read()
      await proof.check(
        both,
        '两群均有周青，全部只有一行，不列本机，不连接。',
        ui.menu,
        async () => {
          await ui.open([[one], [one]])
          for (const name of ['研发组', '交付组', '全部']) {
            await ui.scope(name, ['周青'])
          }
          await expect(ui.rows).toHaveAttribute('title', '周青 · 研发组、交付组')
          await expect(ui.menu.getByText('访客本机', { exact: true })).toHaveCount(0)
          expect(ui.read()).toEqual([saved])
          offline()
          return '全部只有周青一行，来源为研发组和交付组。两群分别可见同一行，本机没有登记为同伴，探针零连接。'
        },
        ['M088/discover/same', 'M088/discover/self', 'M088/discover/offline']
      )
      await ui.close()
      await proof.check(
        replace,
        '同一成员两台电脑分行，原设备未被覆盖，各群只列对应电脑。',
        ui.menu,
        async () => {
          await ui.open([[one], [member(second)]])
          const extra = '周青 (abc123)'
          await ui.scope('研发组', ['周青'])
          await ui.scope('交付组', [extra])
          await ui.scope('全部', ['周青', extra])
          expect(ui.read()).toEqual([
            saved,
            expect.objectContaining({
              device: 'second',
              owner: 'abc123',
              endpoint: second.endpoint,
              held: true,
              access: 'team-read'
            })
          ])
          offline()
          return '原设备留在研发组，第二台属于交付组，均归同一成员，探针零连接。'
        },
        ['M088/discover/second', 'M088/discover/offline']
      )
    } finally {
      await proof.close()
    }
  }
)

const cache = '重新打开浮窗，目录返回前搜索周青，切换群并查看个人'
test(
  'M088-02 · 刷新仍在等待时，用原名单搜索、切群和查看个人直连',
  notes(
    {
      'groups/cache': cache
    },
    '暂缓二次读取，检查缓存和搜索词。',
    '两群分别登记周青和吴芳，另有个人电脑。',
    '未模拟活动连接或群读取失败。'
  ),
  async ({ workbenchPage: page, electronApp, equipment }, info) => {
    const a = member(equipment.first)
    const b = member(equipment.second, '吴芳', 'def456')
    const ui = await discovery(electronApp, page, equipment, [[a], [b]], '个人电脑')
    await ui.startup()
    await ui.open([[a], [b]])
    await ui.scope('全部', ['周青', '吴芳', '个人电脑'])
    await ui.close()
    const proof = await evidence(page, info)
    try {
      await proof.check(
        cache,
        '仍在刷新，研发组可找到周青，交付组保留搜索词且无匹配，清空后个人只有直连。',
        ui.menu,
        async () => {
          await ui.open([[b], [a]], true)
          await ui.search.fill('周青')
          await ui.scope('研发组', ['周青'])
          await expect(ui.search).toHaveValue('周青')
          await ui.scope('交付组', [])
          await expect(ui.search).toHaveValue('周青')
          await ui.search.fill('')
          await ui.scope('交付组', ['吴芳'])
          await ui.scope('个人', ['个人电脑'])
          await expect(ui.refresh).toBeDisabled()
          return '右上角刷新仍在等待。切到交付组保留搜索词，清除后可见吴芳，个人页只显示个人电脑。'
        },
        ['M088/groups/cache']
      )
    } finally {
      await ui.finish()
      await proof.close()
    }
    await ui.scope('研发组', ['吴芳'])
    await ui.scope('交付组', ['周青'])
  }
)

const address = '变更研发组设备的地址，重开浮窗'
const conflict = '让另一个账号发布已登记设备的公钥，重开浮窗'
test(
  'M088-03 · 更新已知团队设备的地址，保留同名个人记录，公钥归属冲突时停止',
  notes(
    {
      'managed/address': address,
      'managed/conflict': conflict
    },
    '按设备身份核对原生配对、地址和成员归属。',
    '先保存周青的个人记录，另有一台周青的团队设备。',
    '只核对受托管记录与同名个人记录，地址均为不同回环端口。'
  ),
  async ({ workbenchPage: page, electronApp, equipment }, info) => {
    const { first, second, spare } = equipment
    const ui = await discovery(electronApp, page, equipment, [[member(first)], []], '周青')
    await ui.startup()
    const before = ui.read()
    expect(before).toEqual([
      expect.objectContaining({
        device: 'first',
        owner: 'abc123',
        name: '周青 (abc123)',
        endpoint: first.endpoint
      }),
      expect.objectContaining({
        device: 'spare',
        owner: undefined,
        name: '周青',
        endpoint: spare.endpoint
      })
    ])
    const proof = await evidence(page, info)
    try {
      await proof.check(
        address,
        '团队设备沿用原编号和配对，仅地址变化。个人电脑保留。',
        ui.menu,
        async () => {
          await ui.open([[member(first, '周青', 'abc123', second.endpoint)], []])
          await ui.scope('个人', ['周青'])
          await ui.scope('研发组', ['周青 (abc123)'])
          await ui.scope('全部', ['周青', '周青 (abc123)'])
          expect(ui.read()).toEqual([{ ...before[0], endpoint: second.endpoint }, before[1]])
          return '共两台。团队设备沿用原编号，地址已换。个人记录的配对、地址和归属不变。'
        },
        ['M088/managed/address']
      )
      const updated = ui.read()
      await ui.close()
      await proof.check(
        conflict,
        '浮窗提示无法确认归属，既有地址和归属均不变。',
        ui.menu,
        async () => {
          await ui.open([[member(first, '吴芳', 'def456')], []])
          const warning = ui.menu.getByRole('status').filter({ hasText: '无法确认主机归属' })
          await expect(warning).toContainText('1 台主机未同步')
          await expect(warning).toContainText('吴芳')
          expect(ui.read()).toEqual(updated)
          return `${await warning.innerText()}。两条记录的编号、归属、地址和配对均未变化。`
        },
        ['M088/managed/conflict']
      )
    } finally {
      await proof.close()
    }
  }
)

const names = '重开浮窗，两群都将工号补为周青'
const identity = '另一个账号使用周青这个名字和原设备，重开浮窗'
test(
  'M088-04 · 按设备补齐工号对应的姓名，保留自定义名称和旧账号归属',
  notes(
    {
      'name/placeholder': names,
      'name/custom': names,
      'name/identity': identity
    },
    '补齐工号时保留改名，另一个账号同名时核对原配对归属。',
    '团队设备最初均显示工号，另有同名个人设备。',
    '用主机偏好准备自定义名，未验证改名弹窗。'
  ),
  async ({ workbenchPage: page, electronApp, equipment }, info) => {
    const { first, second } = equipment
    const alpha = member(first, 'abc123')
    const beta = member(second, 'def456', 'def456')
    const ui = await discovery(electronApp, page, equipment, [[alpha], [beta]], '周青')
    await ui.startup()
    const saved = ui.read()
    expect(saved).toEqual([
      expect.objectContaining({ device: 'first', owner: 'abc123', name: 'abc123' }),
      expect.objectContaining({ device: 'second', owner: 'def456', name: 'def456' }),
      expect.objectContaining({ device: 'spare', owner: undefined, name: '周青' })
    ])
    await page.evaluate(async (id) => {
      const state = window.__store!.getState()
      await state.updateSettingsOrThrow({
        hostSettingOverrides: {
          ...state.settings?.hostSettingOverrides,
          [`runtime:${encodeURIComponent(id)}`]: { displayLabel: '我的测试机' }
        }
      })
    }, saved[1].id)
    await ui.open([[alpha], [beta]])
    await ui.scope('全部', ['abc123', '我的测试机', '周青'])
    await ui.close()
    const proof = await evidence(page, info)
    const renamed = member(second, '周青', 'def456')
    try {
      await proof.check(
        names,
        '工号补为姓名并与个人设备区分，自定义名称不变。',
        ui.menu,
        async () => {
          await ui.open([[member(first)], [renamed]])
          await ui.scope('研发组', ['周青 (abc123)'])
          await ui.scope('交付组', ['我的测试机'])
          await ui.scope('全部', ['周青 (abc123)', '我的测试机', '周青'])
          expect(ui.read()).toEqual(saved)
          return '研发组显示周青 (abc123)，个人仍为周青，交付组保留我的测试机。三台设备配对与所属账号未变。'
        },
        ['M088/name/placeholder', 'M088/name/custom']
      )
      await ui.close()
      await proof.check(
        identity,
        '不把原配对改给另一个同名账号。',
        ui.menu,
        async () => {
          await ui.open([[member(first, '周青', 'ghi789')], [renamed]])
          await expect(ui.menu.getByRole('status')).toContainText('无法确认主机归属')
          expect(ui.read()).toEqual(saved)
          return '已提示归属不明，第一台设备仍归 abc123，原配对与地址不变。'
        },
        ['M088/name/identity']
      )
    } finally {
      await proof.close()
    }
  }
)

import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { groups, prepareTeams } from '../../support/team-directory'

const [a, b, c, d, e] = groups
const context = (scenario: string, setup: string, scope: string) => [
  { type: '场景', description: scenario },
  { type: '环境', description: '本机工作树' },
  {
    type: '前提',
    description: `独立空配置，项目墙的群列表、目录读取和主机同步使用本机模拟响应。${setup}`
  },
  {
    type: '范围',
    description: `仅核对本机界面和绑定，不验真实账号、群空间、主机同步或重启。${scope}`
  }
]

test(
  'M219-01 · 首次只绑定研发组，同窗继续登记，重开已登记多仓项目显示名片名',
  {
    annotation: [
      ...pointNotes('M219', ['single', 'name']),
      ...context(
        '选群后继续配置团队。',
        '研发组 101 有甲的主机地址、已登记的多仓项目和单仓项目。名片名、登记名和仓库清单名不同。',
        '模拟项目服务提供名片原文，不验登记写入。'
      )
    ]
  },
  async ({ electronApp, workbenchPage: page }, info) => {
    const ui = await prepareTeams(electronApp, page, [], true)
    const proof = await evidence(page, info)
    try {
      await proof.check('在连接团队只选择甲的研发组', '只选中群 101，空间 501。', ui.dialog, () =>
        ui.multi([a])
      )
      const original = await ui.dialog.elementHandle()
      await proof.check(
        '绑定团队',
        '原弹窗显示成员甲、主机地址和可用的登记项目按钮。',
        ui.dialog,
        async () => {
          await ui.submit.click()
          const detail = await ui.detail(a)
          await expect(ui.dialog.getByRole('button', { name: '登记项目' })).toBeEnabled()
          expect(await ui.dialog.evaluate((element, old) => element === old, original)).toBe(true)
          await ui.submitted([a])
          await ui.bindings([a])
          return `${detail}，同窗可登记项目`
        }
      )
      const directory = ui.dialog.getByRole('table', { name: '团队项目目录' })
      await proof.check(
        '关闭详情后从团队设置重开研发组',
        '多仓项目显示名片名「云杉协作平台」，另一行仍是「独立仓库」。',
        directory,
        async () => {
          await ui.close.click()
          await expect(ui.dialog).toBeHidden()
          await expect
            .poll(async () => (await ui.observed()).projects)
            .toContain('3df0227a-c643-46d7-a280-b07439f724b1')
          await ui.trigger.click()
          await page.getByRole('menuitem', { name: a.name, exact: true }).click()
          await ui.detail(a)
          const rows = directory.locator('tbody tr')
          await expect(rows).toHaveCount(2)
          const project = rows.filter({ hasText: '多仓项目' })
          await expect(project.getByText('云杉协作平台', { exact: true })).toBeVisible()
          await expect(project).not.toContainText(/研发目录旧名|仓库清单名/)
          await expect(
            rows.filter({ hasNotText: '多仓项目' }).getByText('独立仓库', { exact: true })
          ).toBeVisible()
          return (await rows.allInnerTexts()).join('，')
        }
      )
    } finally {
      await proof.close()
    }
  }
)

test(
  'M198-01 · 跨搜索词绑定两个群，再添加团队时只能选未绑定的群',
  {
    annotation: [
      ...pointNotes('M198', ['multi', 'duplicate']),
      ...pointNotes('M198', { 'multi/selection': '先搜索研发组选择甲，再搜索交付组选择乙' }).filter(
        (note) => note.type.startsWith('验收条件/')
      ),
      ...context(
        '首次跨搜索词多选，再追加一个未绑定的同名群。',
        '研发组和交付组名称不同。',
        '不核对重开后的持久化。'
      )
    ]
  },
  async ({ electronApp, workbenchPage: page }, info) => {
    const ui = await prepareTeams(electronApp, page)
    const proof = await evidence(page, info)
    try {
      await proof.check(
        '先搜索研发组选择甲，再搜索交付组选择乙',
        '显示已选择两个群，101 对应 501，102 对应 502。',
        ui.dialog,
        () => ui.multi([a, b]),
        ['M198/multi/selection']
      )

      await ui.submit.click()
      await expect(ui.dialog).toBeHidden()
      await ui.bindings([a, b])
      await proof.check(
        '从团队设置点添加团队并打开群列表',
        '甲和乙已添加且禁用，丙的同名研发组仍可选。',
        page.getByRole('listbox'),
        async () => {
          await ui.trigger.click()
          await page.getByRole('menuitem', { name: '添加团队' }).click()
          await ui.combo.click()
          for (const group of [a, b]) {
            await expect(ui.option(group)).toContainText('已添加')
            await expect(ui.option(group)).toHaveAttribute('aria-disabled', 'true')
          }
          await expect(ui.option(c)).toBeEnabled()
          return `${await ui.option(a).innerText()}，${await ui.option(b).innerText()}，丙可选`
        }
      )
      await proof.check(
        '点击已添加的甲的研发组',
        '群列表仍打开，没有待选群，绑定按钮仍不可用，未新增绑定请求。',
        page.getByRole('listbox'),
        async () => {
          await ui.selected([])
          await expect(ui.submit).toBeDisabled()
          await ui.submitted([a, b])
          await ui.attemptAdded(a)
          await ui.bindings([a, b])
          return `点击甲所在行后待选为零，提交按钮禁用，累计提交 ${await ui.submitted([a, b])}`
        }
      )
      await proof.check(
        '选择丙的研发组',
        '单选后候选列表收起，只显示群 103 和空间 503。',
        ui.dialog,
        async () => {
          await ui.option(c).click()
          await expect(ui.search).toBeHidden()
          await expect(ui.combo).toHaveText(c.name)
          return ui.selected([c])
        }
      )
      await proof.check(
        '绑定丙的研发组',
        '弹窗显示丙的目录，三个绑定各有一条。',
        ui.dialog,
        async () => {
          await ui.submit.click()
          const detail = await ui.detail(c)
          await ui.submitted([a, b, c])
          return `${detail}，绑定 ${await ui.bindings([a, b, c])}`
        }
      )
    } finally {
      await proof.close()
    }
  }
)

test(
  'M193-01 · 按群号打开两个同名研发组，取消修改各回原群',
  {
    annotation: [
      ...pointNotes('M193', ['menu', 'identity', 'edit']),
      ...pointNotes('M193', {
        'identity/primary': '打开研发组 101',
        'identity/additional': '打开研发组 103'
      }).filter((note) => note.type.startsWith('验收条件/')),
      ...context(
        '逐个检查同名群的身份和修改入口。',
        '先绑定甲和丙的研发组，两份目录的成员和主机不同。',
        '不提交替换。'
      )
    ]
  },
  async ({ electronApp, workbenchPage: page }, info) => {
    const ui = await prepareTeams(electronApp, page)
    const proof = await evidence(page, info)
    try {
      await ui.multi([a, c])
      await ui.submit.click()
      await expect(ui.dialog).toBeHidden()
      await proof.check(
        '打开团队设置菜单',
        '研发组有两行，各标自己的群号。',
        page.getByRole('menu'),
        async () => {
          await ui.trigger.click()
          const rows = page.getByRole('menuitem').filter({ hasText: a.name })
          await expect(rows).toHaveCount(2)
          for (const group of [a, c]) {
            await expect(ui.item(group)).toBeVisible()
          }
          return (await rows.allInnerTexts()).join('，')
        }
      )
      for (const group of [a, c]) {
        if (group === c) {
          await ui.trigger.click()
        }
        await proof.check(
          `打开研发组 ${group.groupId}`,
          '查看该群名称、两项编号和独有成员与主机。',
          ui.dialog,
          async () => {
            await ui.item(group).click()
            return ui.detail(group)
          },
          [group === a ? 'M193/identity/primary' : 'M193/identity/additional']
        )
        await proof.check(
          `修改研发组 ${group.groupId} 并选交付组`,
          '单选后列表收起，只显示交付组和确认修改。',
          ui.dialog,
          async () => {
            await ui.dialog.getByRole('button', { name: '修改团队' }).click()
            await ui.combo.click()
            await ui.option(b).click()
            await expect(ui.search).toBeHidden()
            await expect(ui.combo).toHaveText(b.name)
            await expect(ui.dialog.getByRole('button', { name: '确认修改' })).toBeEnabled()
            return ui.selected([b])
          }
        )
        await proof.check(
          `取消修改研发组 ${group.groupId}`,
          '返回原群和原成员的主机，两个绑定不变。',
          ui.dialog,
          async () => {
            await ui.dialog.getByRole('button', { name: '取消', exact: true }).click()
            const detail = await ui.detail(group)
            await ui.submitted([a, c])
            return `${detail}，绑定 ${await ui.bindings([a, c])}`
          }
        )
        await ui.close.click()
        await expect(ui.dialog).toBeHidden()
      }
    } finally {
      await proof.close()
    }
  }
)

test(
  'M086-01 · 修改团队前提示会丢弃草稿，取消或换群失败后保留原地址草稿',
  {
    annotation: [
      ...pointNotes('M086', ['warn', 'choose']),
      ...context(
        '成员甲在研发组编辑主机地址后改变主意。',
        '另有丁和戊的两个审阅组可选，戊的目录读取会触发限流。',
        '取消、读取失败和重复选择后查草稿与本地绑定，未读回真实群目录。'
      )
    ]
  },
  async ({ electronApp, workbenchPage: page }, info) => {
    const ui = await prepareTeams(electronApp, page, [e])
    const proof = await evidence(page, info)
    try {
      await ui.multi([a, b])
      await ui.submit.click()
      await expect(ui.dialog).toBeHidden()
      await ui.trigger.click()
      await page.getByRole('menuitem').filter({ hasText: a.name }).click()
      await ui.detail(a)
      await proof.check(
        '修改甲的主机地址但不保存，再点修改团队',
        '确认前显示丢弃未保存内容的提示。',
        ui.dialog,
        async () => {
          await ui.address.fill('draft-101')
          await expect(ui.address).toHaveValue('draft-101')
          await ui.dialog.getByRole('button', { name: '修改团队' }).click()
          const warning = ui.dialog.getByText('修改团队后将丢弃未保存的内容。')
          await expect(warning).toBeVisible()
          return warning.innerText()
        }
      )
      await proof.check(
        '搜索审阅组',
        '两个审阅组分别显示群主丁和戊，人数为 45 和 56。',
        page.getByRole('listbox'),
        async () => {
          await ui.combo.click()
          await ui.search.fill(d.name)
          await expect(page.getByRole('option')).toHaveCount(2)
          for (const group of [d, e]) {
            await expect(ui.option(group)).toContainText(group.name)
            await expect(ui.option(group)).toContainText(`${group.memberCount} 人`)
          }
          return (await page.getByRole('option').allInnerTexts()).join('，')
        }
      )
      for (const group of [d, e]) {
        await proof.check(
          `选择群主为${group.ownerName}的审阅组`,
          `仅选中群 ${group.groupId}，选择面板收起。`,
          ui.dialog,
          async () => {
            if (group === e) {
              await ui.combo.click()
            }
            await ui.option(group).click()
            await expect(ui.search).toBeHidden()
            await expect(ui.combo).toHaveText(group.name)
            return ui.selected([group])
          }
        )
      }
      await proof.check(
        '取消修改并核对地址',
        '研发组草稿保留，两个绑定不变，未提交群目录。',
        ui.dialog,
        async () => {
          await ui.dialog.getByRole('button', { name: '取消', exact: true }).click()
          await expect(ui.dialog.locator('dl dd')).toHaveText([a.groupId, a.spaceId])
          await expect(ui.address).toHaveValue('draft-101')
          await ui.submitted([a, b])
          return `${await ui.address.inputValue()}，绑定 ${await ui.bindings([a, b])}`
        }
      )

      await proof.check(
        '重新修改团队，选择戊的审阅组并确认修改',
        '提示新目录读取受限，原有绑定未变。',
        ui.dialog,
        async () => {
          await ui.dialog.getByRole('button', { name: '修改团队' }).click()
          await ui.combo.click()
          await ui.option(e).click()
          await ui.selected([e])
          await ui.dialog.getByRole('button', { name: '确认修改' }).click()
          const alert = ui.dialog.getByRole('alert').filter({ hasText: '未能读取新团队目录' })
          await expect(alert).toContainText('限流')
          await ui.submitted([a, b, e])
          return `${await alert.locator('p').first().innerText()}，绑定 ${await ui.bindings([a, b])}`
        }
      )
      async function backToDraft() {
        await ui.dialog.getByRole('button', { name: '取消', exact: true }).click()
        await expect(ui.dialog.locator('dl dd')).toHaveText([a.groupId, a.spaceId])
        await expect(ui.address).toHaveValue('draft-101')
        await ui.submitted([a, b, e])
        return `${await ui.address.inputValue()}，绑定 ${await ui.bindings([a, b])}`
      }
      await proof.check(
        '读取失败后取消修改',
        '回到 101，地址草稿未丢失，两项绑定都没变。',
        ui.dialog,
        backToDraft
      )
      await proof.check(
        '再进入修改页查看交付组',
        '已绑定的交付组禁止选择，同列表中的审阅组可选。',
        page.getByRole('listbox'),
        async () => {
          await ui.dialog.getByRole('button', { name: '修改团队' }).click()
          await ui.combo.click()
          await expect(ui.option(b)).toContainText('已添加')
          await expect(ui.option(b)).toHaveAttribute('aria-disabled', 'true')
          await expect(ui.option(d)).toBeEnabled()
          return `${await ui.option(b).innerText()}，丁的审阅组可选`
        }
      )
      await proof.check(
        '收起列表并取消修改',
        '仍显示 101 的原稿，未提交交付组。',
        ui.dialog,
        async () => {
          await ui.search.press('Escape')
          await expect(ui.search).toBeHidden()
          return backToDraft()
        }
      )
    } finally {
      await proof.close()
    }
  }
)

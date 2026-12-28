import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { workspaceOptions } from '../../support/workspace-options'

test(
  'M037-01 · 工作区筛选为空时从顶栏切换分组，再找回原工作区',
  {
    annotation: [
      ...pointNotes('M037', ['header', 'visible']),
      {
        type: '场景',
        description: '按项目分组时列表没有匹配项。从顶栏打开工作区选项，取消分组，再清除筛选。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '临时仓库有主工作树和普通工作树。只显示没有工作树的模拟主机，不建立远端连接。'
      },
      {
        type: '范围',
        description: '验证空列表入口、分组切换和恢复。未验首次无项目、跨主机、排序与卡片样式切换。'
      }
    ]
  },
  async ({ workbenchPage, seededRepoPath }, info) => {
    const options = await workspaceOptions(workbenchPage, seededRepoPath)
    const proof = await evidence(workbenchPage, info)
    try {
      await proof.check(
        '查看空列表',
        '工作区列表提示未找到工作区，鼠标和焦点移出、无保留提示时，顶栏仍有唯一可见的工作区选项。',
        options.sidebar,
        options.empty
      )
      await proof.check(
        '打开工作区选项',
        '菜单显示分组、排序和筛选条件，当前按项目分组。',
        options.menu,
        options.open
      )
      await proof.check(
        '选择无分组',
        '菜单选中无分组，筛选仍生效，列表仍为空。',
        options.menu,
        options.ungroup
      )
      await proof.check(
        '清除筛选条件',
        '原有两棵工作树重新显示，顶栏只有一个入口，重开菜单仍选中无分组。',
        options.sidebar,
        options.restore
      )
    } finally {
      await proof.close()
    }
  }
)

const groupings = [
  { key: 'project', id: 'repo', label: '项目', pattern: /^(项目|Project)$/i },
  { key: 'status', id: 'workspace-status', label: '状态', pattern: /^(状态|Status)$/i },
  { key: 'review', id: 'pr-status', label: 'PR', pattern: /^PR$/i }
]
const clearGroup = (label: string) => `保留${label}分组，清除筛选并核对两张卡片`
const restore = '切到无分组并清除筛选'
const byName = '将排序方式从手动改为名称'
const classic = '将卡片样式从极简改为经典'
const onlyRemote = '将主机范围限于没有工作区的测试主机'
const allHosts = '从空列表恢复所有主机'
const access = (name: string) => `按${name}分组，使用 Tab 和回车打开工作区选项`

test(
  'M037-02 · 空列表的三种分组均能用键盘打开工作区选项，恢复后可调整排序、卡片和主机',
  {
    annotation: [
      ...pointNotes('M037', {
        ...Object.fromEntries(
          groupings.map((group) => [
            `access/${group.key}`,
            [access(group.label), clearGroup(group.label)]
          ])
        ),
        'access/sort': [restore, byName],
        'access/card': [byName, classic],
        'access/host': [onlyRemote, allHosts]
      }),
      {
        type: '场景',
        description:
          '逐个分组从空列表打开列顶菜单，清除筛选找回两张卡片。再调整排序、卡片样式和主机范围。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '两棵本地工作树，手动排列顺序为 Z、A。起初仅选中没有工作树的模拟 SSH 主机。'
      },
      {
        type: '范围',
        description:
          '仅检验列顶入口、菜单和本机列表变化。模拟主机不建立连接，未验远端工作树或重启。'
      }
    ]
  },
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    const ui = await workspaceOptions(page, seededRepoPath)
    const { sidebar, menu, trigger, rows } = ui
    const proof = await evidence(page, info)
    const empty = sidebar.getByText(/^(No workspaces found|未找到工作区)$/i)
    const key = (name: string) => `M037/access/${name}`
    const titles = () =>
      rows.evaluateAll((items) =>
        items
          .map((el) => ({
            top: el.getBoundingClientRect().top,
            title: el.querySelector('[data-worktree-title-inline-rename]')?.textContent?.trim()
          }))
          .sort((a, b) => a.top - b.top)
          .map(({ title }) => title)
      )
    async function submenu(label: RegExp) {
      await trigger.click()
      const entry = menu.getByRole('menuitem').filter({ has: page.getByText(label) })
      await entry.focus()
      await page.keyboard.press('ArrowRight')
      await expect(entry).toHaveAttribute('aria-expanded', 'true')
    }
    async function dismiss() {
      if (await menu.isVisible()) {
        await page.keyboard.press('Escape')
      }
      if (await menu.isVisible()) {
        await page.keyboard.press('Escape')
      }
      await expect(menu).toBeHidden()
    }
    const checkNames = async (expected: string[]) => {
      await expect(rows).toHaveCount(2)
      await expect.poll(titles).toEqual(expected)
      await expect(ui.trees.main).toBeInViewport()
      await expect(ui.trees.card).toBeInViewport()
      return `两张卡片从上到下为 ${(await titles()).join('、')}。`
    }
    try {
      await page.evaluate(async () => {
        const state = window.__store!.getState()
        const trees = state.worktreesByRepo[state.activeRepoId!]
        if (trees.length !== 2 || !state.activeWorktreeId) {
          throw new Error('需有两棵树和一个当前工作区')
        }
        state.setSortBy('manual')
        for (const tree of trees) {
          const saved = await state.updateWorktreeMeta(
            tree.id,
            {
              displayName: tree.id === state.activeWorktreeId ? 'Z' : 'A',
              manualOrder: tree.id === state.activeWorktreeId ? 200 : 100
            },
            { executionHostId: tree.hostId ?? 'local' }
          )
          if (!saved.ok) {
            throw new Error(saved.error)
          }
        }
      })
      const toggle = menu.locator('[data-slot="toggle-group-item"]')
      for (const [index, group] of groupings.entries()) {
        await proof.check(
          access(group.label),
          '空列表顶端只有一个入口，Tab 可聚焦，回车打开菜单并显示当前分组。',
          menu,
          async () => {
            if (index) {
              await toggle.filter({ hasText: group.pattern }).click()
              await page.keyboard.press('Escape')
              await expect(menu).toBeHidden()
            }
            await expect(
              page.getByRole('button', { name: /^(Workspace options|工作区选项)/i })
            ).toHaveCount(1)
            await expect(rows).toHaveCount(0)
            await expect(empty).toBeVisible()
            await trigger.focus()
            await page.keyboard.press('Shift+Tab')
            await expect(trigger).not.toBeFocused()
            await page.keyboard.press('Tab')
            await expect(trigger).toBeFocused()
            await page.keyboard.press('Enter')
            await expect(menu).toBeVisible()
            const selected = toggle.filter({ hasText: group.pattern })
            await expect(selected).toHaveAttribute('data-state', 'on')
            await expect
              .poll(() => page.evaluate(() => window.__store!.getState().groupBy))
              .toBe(group.id)
            return `列表 ${await rows.count()} 行，菜单已展开，当前分组「${await selected.innerText()}」。`
          },
          [key(group.key)]
        )
        await proof.check(
          clearGroup(group.label),
          `仍按${group.label}分组，筛选已清除，主树和普通树均回到列表。`,
          sidebar,
          async () => {
            await dismiss()
            await ui.clear.click()
            await expect(empty).toBeHidden()
            await expect(rows).toHaveCount(2)
            await expect(ui.trees.main).toBeInViewport()
            await expect(ui.trees.card).toBeInViewport()
            await expect.poll(async () => (await titles()).toSorted()).toEqual(['A', 'Z'])
            await expect
              .poll(() =>
                page.evaluate(() => {
                  const { groupBy, visibleWorkspaceHostIds } = window.__store!.getState()
                  return { groupBy, visibleWorkspaceHostIds }
                })
              )
              .toEqual({ groupBy: group.id, visibleWorkspaceHostIds: null })
            return `${group.label}分组保留，主机范围已恢复，两张卡片为 ${(await titles()).join('、')}。`
          },
          [key(group.key)]
        )
        await page.evaluate(() =>
          window.__store!.getState().setVisibleWorkspaceHostIds(['ssh:synthetic-empty'])
        )
        await expect(rows).toHaveCount(0)
        await expect(empty).toBeVisible()
        await trigger.click()
        await expect(menu).toBeVisible()
      }
      await proof.check(
        restore,
        '恢复两张卡片，手动排序的 Z 在 A 前面。',
        sidebar,
        async () => {
          await toggle.filter({ hasText: /^(无|None)$/i }).click()
          await dismiss()
          await ui.clear.click()
          await expect(empty).toBeHidden()
          return checkNames(['Z', 'A'])
        },
        [key('sort')]
      )
      await proof.check(
        byName,
        '名称排序生效，A 在 Z 前，两张卡片仍是极简样式。',
        sidebar,
        async () => {
          await submenu(/^(排序方式|Sort by)$/i)
          const choice = page.getByRole('menuitemradio', { name: /^(名称|Name)$/i })
          await expect(choice).toHaveAttribute('aria-checked', 'false')
          await choice.click()
          await expect(choice).toHaveAttribute('aria-checked', 'true')
          await dismiss()
          await expect
            .poll(() => page.evaluate(() => window.__store!.getState().sortBy))
            .toBe('name')
          await expect(rows.locator('[data-worktree-card-v2]')).toHaveCount(2)
          return checkNames(['A', 'Z'])
        },
        [key('sort'), key('card')]
      )
      await proof.check(
        classic,
        '两棵树都改为经典卡片，名称顺序不变。',
        sidebar,
        async () => {
          await submenu(/^(卡片样式|Card style)$/i)
          await page.getByRole('menuitemradio', { name: /^(经典|Classic)$/i }).click()
          await expect(menu).toBeHidden()
          await expect
            .poll(() => page.evaluate(() => window.api.settings.get()))
            .toMatchObject({
              experimentalNewWorktreeCardStyle: false,
              experimentalWorktreeCardV2: false
            })
          await expect(rows.locator('[data-worktree-card-v2]')).toHaveCount(0)
          return `已保存经典样式。${await checkNames(['A', 'Z'])}`
        },
        [key('card')]
      )
      for (const all of [false, true]) {
        await proof.check(
          all ? allHosts : onlyRemote,
          all ? '两棵树按名称顺序恢复。' : '本地卡片隐藏，列表提示没有匹配项。',
          sidebar,
          async () => {
            await submenu(/^(主机|Hosts)$/i)
            const option = page.getByRole('menuitemcheckbox', {
              name: all ? /^(所有主机|All hosts)/i : /Empty test host/i
            })
            await expect(option).toHaveAttribute('aria-checked', 'false')
            await option.click()
            await expect(option).toHaveAttribute('aria-checked', 'true')
            await dismiss()
            await expect
              .poll(() => page.evaluate(() => window.__store!.getState().visibleWorkspaceHostIds))
              .toEqual(all ? null : ['ssh:synthetic-empty'])
            if (all) {
              return checkNames(['A', 'Z'])
            }
            await expect(rows).toHaveCount(0)
            await expect(empty).toBeVisible()
            return `只选测试主机，列表显示「${await empty.innerText()}」，0 张卡片。`
          },
          [key('host')]
        )
      }
    } finally {
      await proof.close()
    }
  }
)

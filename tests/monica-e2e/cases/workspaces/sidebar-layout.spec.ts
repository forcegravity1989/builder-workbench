import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { projectTest as test } from '../../support/project-links'
import { checkTools, toolActions } from '../../support/rail-tools'
import { navigationLayout, twoProjectRows } from '../../support/sidebar-layout'

test(
  'M036-01 · 关闭应用栏后在列表底部找到项目墙和版本工作区',
  {
    annotation: [
      ...pointNotes('M036', {
        'layout/tools': [...toolActions('左侧应用栏'), ...toolActions('列表底部')],
        'layout/rail': '查看左侧导航',
        'layout/footer': '在实验性设置关闭应用栏并返回',
        'layout/disable': '在实验性设置关闭应用栏并返回'
      }),
      {
        type: '场景',
        description: '在左栏和底栏分别打开帮助、主机状态和设置，切换布局后找回项目墙和版本工作区。'
      },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '临时项目的工作区列表展开，已完成初始引导。' },
      {
        type: '范围',
        description: '仅查主窗口位置和入口，未验迁移、重启、窄栏滚动、全局页面及其他窗口。'
      }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    const ui = await navigationLayout(page)
    const proof = await evidence(page, info)
    try {
      await proof.check(
        '查看左侧导航',
        '项目墙和版本工作区在列表左侧，显示当前项在同一栏，活动入口可见，主进程两项均已开启。',
        ui.rail,
        ui.left,
        ['M036/layout/rail']
      )
      await checkTools(page, proof, ui.rail, '左侧应用栏')
      await proof.check('收起工作区列表', '左栏保留项目墙，显示当前项隐藏。', ui.rail, ui.close)
      await proof.check(
        '在实验性设置关闭应用栏并返回',
        '列表底部出现两个入口，定位按钮在右侧，独立栏消失，活动中心同时关闭。',
        ui.footer,
        ui.bottom,
        ['M036/layout/footer', 'M036/layout/disable']
      )
      await checkTools(page, proof, ui.footer, '列表底部')
    } finally {
      await proof.close()
    }
  }
)

test(
  'M038-01 · 只选甲后数字键按两张卡片的顺序切换，清除筛选后可切换甲乙四张卡片',
  {
    annotation: [
      ...pointNotes('M038', {
        'rows/pinned': ['查看两个项目的工作区', '只选项目甲'],
        'rows/ordinary': ['查看两个项目的工作区', '只选项目甲'],
        'rows/clear': ['只选项目甲', '清除项目筛选'],
        'keys/selected': '只选甲后按顺序切换两张卡片',
        'keys/clear': '清除筛选后按顺序切换四张卡片'
      }),
      { type: '场景', description: '从工作区选项只保留项目甲，再恢复两个项目。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '临时项目甲和乙各有一棵普通主工作树和一棵固定的草稿树，不重复显示固定项。'
      },
      {
        type: '范围',
        description:
          '向隔离主窗口发送组合键，核对本机两区前四个数字键，未验系统级按键、版本区、跨主机、活动、文件夹或其余数字键。'
      }
    ]
  },
  async ({ workbenchPage: page, projects, electronApp }, info) => {
    const ui = await twoProjectRows(page, projects)
    const win = await electronApp.browserWindow(page)
    const proof = await evidence(page, info)
    const both = ['M038/rows/pinned', 'M038/rows/ordinary']
    async function jumpThrough(count: number) {
      const rows = ui.sidebar.locator('[role=option][data-worktree-id]')
      await expect(rows).toHaveCount(count)
      const options = page.getByRole('button', { name: /^(工作区选项|Workspace options)/i })
      const results: string[] = []
      const order = () =>
        rows.evaluateAll((nodes) =>
          nodes
            .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
            .map((node) => node.getAttribute('data-worktree-id'))
        )
      const ids = await order()
      const rowAt = (index: number) => rows.and(page.locator(`[data-worktree-id="${ids[index]}"]`))
      await rowAt(count - 1).click()
      await expect(rowAt(count - 1)).toHaveAttribute('aria-current', 'page')
      for (let index = 0; index < count; index++) {
        expect(await order()).toEqual(ids)
        const target = rowAt(index)
        await expect(target).not.toHaveAttribute('aria-current', 'page')
        const key = `${process.platform === 'darwin' ? 'Meta' : 'Control'}+${index + 1}`
        await expect
          .poll(() => page.evaluate(() => window.__store!.getState().activeView))
          .toBe('terminal')
        // A newly mounted terminal can reclaim focus. Reacquire only the starting focus,
        // never replay the shortcut or retry the resulting selection.
        await expect(async () => {
          await options.focus({ timeout: 1000 })
          await expect(options).toBeFocused({ timeout: 500 })
        }).toPass({ timeout: 8000 })
        // CDP keyboard events can bypass Electron's before-input-event shortcut routing.
        const delivered = await win.evaluate(
          async ({ webContents }, digit) => {
            const mac = process.platform === 'darwin'
            const modifiers: Electron.KeyboardInputEvent['modifiers'] = [mac ? 'meta' : 'control']
            let finish!: (received: boolean) => void
            const pressed = new Promise<boolean>((resolve) => {
              finish = resolve
            })
            const record = (_event: Electron.Event, input: Electron.Input) => {
              if (input.type === 'keyDown' && input.key === digit) {
                finish(input.meta === mac && input.control === !mac && !input.shift && !input.alt)
              }
            }
            webContents.on('before-input-event', record)
            const timer = setTimeout(() => finish(false), 5000)
            try {
              webContents.sendInputEvent({ type: 'keyDown', keyCode: digit, modifiers })
              webContents.sendInputEvent({ type: 'keyUp', keyCode: digit, modifiers })
              return await pressed
            } finally {
              clearTimeout(timer)
              webContents.removeListener('before-input-event', record)
            }
          },
          String(index + 1)
        )
        expect(delivered, `${key} 应送达主窗口`).toBe(true)
        await expect(target).toHaveAttribute('aria-current', 'page')
        await expect(rows.and(page.locator('[aria-current=page]'))).toHaveCount(1)
        await expect
          .poll(() => page.evaluate(() => window.__store!.getState().activeWorktreeId))
          .toBe(ids[index])
        expect(await order()).toEqual(ids)
        results.push(
          `${key} → ${await target.locator('[data-worktree-title-inline-rename]').innerText()}`
        )
      }
      return results.join('，')
    }
    try {
      await proof.check(
        '查看两个项目的工作区',
        '两项目各有一张固定卡片和一张普通卡片。',
        ui.sidebar,
        ui.before,
        both
      )
      await proof.check(
        '只选项目甲',
        '两个区域各剩项目甲一张卡片，项目乙两张均消失，两项目均仍只固定草稿。',
        ui.sidebar,
        ui.select,
        [...both, 'M038/rows/clear']
      )
      await proof.check(
        '只选甲后按顺序切换两张卡片',
        '数字快捷键 1、2 依次选中甲的固定卡片和普通卡片，活动工作区与高亮行一致。',
        ui.sidebar,
        () => jumpThrough(2),
        ['M038/keys/selected']
      )
      await proof.check(
        '清除项目筛选',
        '四张卡片回到各自原分组，只有两张草稿仍固定。',
        ui.sidebar,
        ui.clear,
        ['M038/rows/clear']
      )
      await proof.check(
        '清除筛选后按顺序切换四张卡片',
        '数字快捷键 1 至 4 依次选中屏幕从上到下的四张卡片，活动工作区与高亮行一致。',
        ui.sidebar,
        () => jumpThrough(4),
        ['M038/keys/clear']
      )
    } finally {
      await proof.close()
    }
  }
)

const hideCurrent = '进入乙的主工作区，再只选项目甲'
const ask = '点击显示当前项'
const cancel = '保留筛选条件'
const confirm = '再次定位并选择调整并显示'

test(
  'M040-05 · 当前工作区被项目筛选隐藏时先询问，确认后保留原项目并高亮当前项',
  {
    annotation: [
      ...pointNotes('M040', {
        'filter/cancel': [hideCurrent, ask, cancel],
        'filter/confirm': [hideCurrent, confirm]
      }),
      { type: '场景', description: '只看甲后尝试定位乙。先取消，再确认扩大项目范围。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '甲乙各有普通和固定工作区，隐藏分离头工作区，当前项未固定。' },
      {
        type: '范围',
        description:
          '核对本机项目范围和当前项。短暂高亮仅依据 DOM 属性出现和消失判定，截图在高亮结束后采集。未验跨主机或其他隐藏原因。'
      }
    ]
  },
  async ({ workbenchPage: page, projects }, info) => {
    const ui = await twoProjectRows(page, projects)
    const [a, b] = ui.repos
    const target = ui.sidebar.locator(`[role=option][data-worktree-id="${b.main}"]`)
    const reveal = page.getByRole('button', { name: /^(显示当前项|Reveal current)$/i })
    const dialog = page.getByRole('dialog', { name: /显示隐藏的工作区|Reveal hidden workspace/i })
    const adjust = dialog.getByRole('button', { name: /调整并显示|Adjust & reveal/i })
    const keep = dialog.getByRole('button', { name: /保留筛选条件|Keep filters/i })
    const proof = await evidence(page, info)
    async function selected(expanded: boolean) {
      const read = () =>
        page.evaluate(() => {
          const state = window.__store!.getState()
          return {
            selected: [...state.filterRepoIds].sort(),
            active: state.activeWorktreeId,
            detached: state.hideDetachedHeadWorkspaces
          }
        })
      await expect.poll(read).toEqual({
        selected: expanded ? [a.id, b.id].sort() : [a.id],
        active: b.main,
        detached: true
      })
      await expect(ui.sidebar.locator('[role=option][data-worktree-id]')).toHaveCount(
        expanded ? 4 : 2
      )
      await expect(ui.sidebar.locator(`[role=option][data-worktree-id="${a.main}"]`)).toBeVisible()
      await expect(target).toHaveCount(expanded ? 1 : 0)
      return `当前仍为乙的主工作区，已选项目 ${(await read()).selected.length} 个，分离头筛选保持开启。`
    }
    const cancelId = 'M040/filter/cancel'
    const confirmId = 'M040/filter/confirm'
    try {
      await page.evaluate(() => window.__store!.getState().setHideDetachedHeadWorkspaces(true))
      await ui.before()
      await proof.check(
        hideCurrent,
        '仅剩甲的两张卡片，乙的主工作区仍为当前项。',
        ui.sidebar,
        async () => {
          await target.click()
          await expect(target).toHaveAttribute('aria-current', 'page')
          const rows = await ui.select()
          return rows + (await selected(false))
        },
        [cancelId, confirmId]
      )
      await proof.check(
        ask,
        '显示保留或调整筛选条件的选择，尚未改变项目范围。',
        dialog,
        async () => {
          await reveal.click()
          await expect(keep).toBeEnabled()
          await expect(adjust).toBeEnabled()
          return `${await dialog.innerText()}。${await selected(false)}`
        },
        [cancelId]
      )
      await proof.check(
        cancel,
        '弹窗关闭，仍只显示甲。',
        ui.sidebar,
        async () => {
          await keep.click()
          await expect(dialog).toBeHidden()
          return selected(false)
        },
        [cancelId]
      )
      await proof.check(
        confirm,
        '甲乙均保留，乙主工作区滚到视野内并短暂高亮，无关筛选不变。',
        target,
        async () => {
          await reveal.click()
          await expect(dialog).toBeVisible()
          await selected(false)
          await Promise.all([
            target
              .and(page.locator('[data-scroll-reveal-highlight="true"]'))
              .waitFor({ state: 'visible', timeout: 8000 }),
            adjust.click()
          ])
          await expect(dialog).toBeHidden()
          await expect(target).toBeInViewport({ ratio: 0.95 })
          await expect(target).toHaveAttribute('aria-current', 'page')
          await expect(target).not.toHaveAttribute('data-scroll-reveal-highlight', 'true')
          return `乙主工作区的 DOM 高亮标记已出现并消失，截图记录高亮结束后的四张卡片。${await selected(true)}`
        },
        [confirmId]
      )
    } finally {
      await proof.close()
    }
  }
)

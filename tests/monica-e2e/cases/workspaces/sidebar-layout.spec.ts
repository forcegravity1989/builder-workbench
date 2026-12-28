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
        '项目墙和版本工作区在列表左侧，显示当前项在同一栏。',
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
  'M038-01 · 只选项目甲，已固定区和普通列表都只显示甲，清除筛选后四张卡片恢复',
  {
    annotation: [
      ...pointNotes('M038', {
        'rows/pinned': ['查看两个项目的工作区', '只选项目甲'],
        'rows/ordinary': ['查看两个项目的工作区', '只选项目甲'],
        'rows/clear': ['只选项目甲', '清除项目筛选']
      }),
      { type: '场景', description: '从工作区选项只保留项目甲，再恢复两个项目。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '临时项目甲和乙各有一棵普通主工作树和一棵固定的草稿树，不重复显示固定项。'
      },
      {
        type: '范围',
        description: '仅查本机工作区两区，未验同仓跨主机、活动、文件夹或数字快捷键。'
      }
    ]
  },
  async ({ workbenchPage: page, projects }, info) => {
    const ui = await twoProjectRows(page, projects)
    const proof = await evidence(page, info)
    const both = ['M038/rows/pinned', 'M038/rows/ordinary']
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
        '两个区域各剩项目甲一张卡片，项目乙两张均消失。',
        ui.sidebar,
        ui.select,
        [...both, 'M038/rows/clear']
      )
      await proof.check('清除项目筛选', '原先四张卡片都回到各自区域。', ui.sidebar, ui.clear, [
        'M038/rows/clear'
      ])
    } finally {
      await proof.close()
    }
  }
)

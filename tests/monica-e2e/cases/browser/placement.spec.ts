import { pointNotes } from '../../support/point-notes'
import { evidence } from '../../support/evidence'
import { test, placement } from '../../support/browser-placement'

const routes = [
  {
    title: 'M096-01 · 从常用链接在当前窗格打开项目手册',
    mode: 'current',
    start: '只有一个窗格，已选择当前窗格展示。',
    result: '手册在原窗格成为选中的标签页，原终端标签页保留。'
  },
  {
    title: 'M096-02 · 从常用链接在右侧新建窗格打开项目手册',
    mode: 'split',
    start: '只有一个窗格，已选择分屏展示。',
    result: '手册在新增的右窗格显示，左边仍是原终端。'
  },
  {
    title: 'M096-03 · 从常用链接复用右侧空白窗格打开项目手册',
    mode: 'reuse',
    start: '已选择分屏展示，左窗格活动，右窗格为空。',
    result: '手册占用原有右窗格，左边仍是原终端，窗口保持两个窗格。'
  },
  {
    title: 'M096-04 · 未设置展示方式时在当前窗格打开项目手册',
    mode: 'default',
    start: '新配置只有一个窗格，尚未选择展示方式。',
    result: '手册在原窗格打开，原终端标签页保留。'
  },
  {
    title: 'M096-05 · 从常用链接打开手册，保留右窗格原有终端',
    mode: 'occupied',
    start: '分屏展示，左窗格活动，右窗格有另一个终端。',
    result: '手册在已有右窗格打开，两侧原终端标签页保留。'
  },
  {
    title: 'M096-06 · 从空窗格打开常用链接，手册原地显示',
    mode: 'empty',
    start: '分屏展示，左边有终端，右侧空白窗格活动。',
    result: '手册在右侧空白窗格打开，左侧终端不变，不再分屏。'
  }
] as const

for (const { title, mode, start, result } of routes) {
  const current = mode === 'current' || mode === 'default'
  const condition = {
    current: 'current/links',
    default: 'current/default',
    split: 'split/linksNew',
    reuse: 'split/linksReuse',
    occupied: 'split/linksOccupied',
    empty: 'split/linksEmpty'
  }[mode]
  test(
    title,
    {
      annotation: [
        ...pointNotes('M096', {
          [condition]: current ? ['点击项目手册', '切回原终端标签页'] : '点击项目手册'
        }),
        { type: '场景', description: `从状态栏点击常用链接「项目手册」。${result}` },
        { type: '环境', description: '本机工作树' },
        { type: '前提', description: `临时项目有终端和回环网页，状态栏显示常用链接。${start}` },
        {
          type: '范围',
          description: '只验常用链接的窗格位置及原标签保留，未验设置切换、旧配置升级和其他入口。'
        }
      ]
    },
    async ({ workbenchPage, manual }, info) => {
      const browser = await placement(workbenchPage, mode, manual.url)
      const proof = await evidence(workbenchPage, info)
      try {
        await proof.check(
          '展开常用链接',
          `${start}列表显示项目手册。`,
          browser.panel,
          browser.prepare
        )
        await proof.check('点击项目手册', result, browser.web, () => browser.open(manual.heading), [
          `M096/${condition}`
        ])
        if (current) {
          await proof.check(
            '切回原终端标签页',
            '原终端在同一窗格恢复显示。',
            browser.terminal,
            browser.returnToTerminal,
            [`M096/${condition}`]
          )
        }
      } finally {
        await proof.close()
      }
    }
  )
}

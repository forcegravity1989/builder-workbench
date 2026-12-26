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
  }
] as const

for (const { title, mode, start, result } of routes) {
  test(
    title,
    {
      annotation: [
        ...pointNotes(
          'M096',
          mode === 'current'
            ? { 'current/links': ['点击项目手册', '切回原终端标签页'] }
            : { [mode === 'split' ? 'split/linksNew' : 'split/linksReuse']: '点击项目手册' }
        ),
        { type: '场景', description: `从状态栏点击常用链接「项目手册」。${result}` },
        { type: '环境', description: '本机工作树' },
        { type: '前提', description: `临时项目有终端和回环网页，状态栏显示常用链接。${start}` },
        {
          type: '范围',
          description:
            '从已设好的展示方式打开常用链接。未验设置切换、旧配置升级、空源窗格、其他入口和已有内容的右窗格。'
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
          mode === 'current'
            ? 'M096/current/links'
            : mode === 'reuse'
              ? 'M096/split/linksReuse'
              : 'M096/split/linksNew'
        ])
        if (mode === 'current') {
          await proof.check(
            '切回原终端标签页',
            '原终端在同一窗格恢复显示。',
            browser.terminal,
            browser.returnToTerminal,
            ['M096/current/links']
          )
        }
      } finally {
        await proof.close()
      }
    }
  )
}

import path from 'node:path'
import { readFileSync } from 'node:fs'
import { attachRepoAndOpenTerminal } from '../../../e2e/desktop/electron-fixtures/orca-restart'
import { withLocalDesktop, type LocalDesktop } from '../../support/local-desktop'
import {
  browserChecks,
  browserNotes,
  browserPlan,
  scrollRepo
} from '../../support/browser-sync-checks'
import { projectTest } from '../../support/project-links'

const test = projectTest.extend<{ shell: LocalDesktop; repo: string }>({
  repo: async ({ projects }, provideFixture) => {
    await provideFixture(scrollRepo(path.dirname(projects.A)))
  },
  shell: async ({ repo }, provideFixture, info) => {
    test.skip(process.platform !== 'win32', '使用 Windows 隔离桌面读取内嵌页标记')
    await withLocalDesktop(
      info,
      async (shell) => {
        await attachRepoAndOpenTerminal(shell.page, repo)
        await provideFixture(shell)
      },
      undefined,
      true
    )
  },
  workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
})

const plan = browserPlan({
  'marker-before-inner-scroll': [
    '滚动内层区域，选取段落并保存一条修改意见',
    '标记 1 与所选段落对齐。',
    ['position'],
    ['Saved note and visible marker bound to fixture A']
  ],
  'marker-after-inner-scroll': [
    '继续滚动内层区域',
    '标记随目标移动，外层网页未动。',
    ['position'],
    ['Marker moves with the selected element while the top-level document remains stationary']
  ],
  'marker-clipped': [
    '让段落完全滚出内层区域',
    '标记隐藏，原意见仍在。',
    ['position'],
    ['目标只被内层容器裁掉，原批注仍在且编号隐藏']
  ],
  'marker-back-in-view': [
    '滚回原段落',
    '原编号回到目标旁。',
    ['position'],
    ['回到可见区域后原批注编号再次对齐目标']
  ],
  'document-a-reload': [
    '在托盘中编辑意见但不保存，刷新原网页',
    '重新加载后原记录、标记位置和未提交的编辑内容均保留。',
    ['reload/list', 'reload/marker'],
    [
      'A real second document load keeps the same saved annotation',
      'The saved annotation marker is visible and aligned after reload',
      'Text and intent of the unsaved tray edit remain available after reload'
    ]
  ],
  'document-b-isolated': [
    '在同一标签点击链接前往文档 B',
    'B 不继承 A 的意见、编辑框或标记。',
    ['reload/other'],
    ['Document B receives neither the annotation, edit draft nor marker from document A']
  ]
})

test(
  'M103-01 · 内层滚动时标记跟随段落，刷新保留批注，切换文档后清空',
  {
    tag: '@headful',
    annotation: browserNotes(
      'M103',
      plan,
      '在内置浏览器中批注有内层滚动条的网页，再刷新和换页。',
      'Windows 隔离桌面，专用空仓与两个本机回环页面。',
      '读取内嵌网页的标记坐标和托盘记录，未验贴图及本地文件。'
    )
  },
  async ({ shell, repo }, info) => {
    const port = Number(
      readFileSync(path.join(shell.userDataDir, 'DevToolsActivePort'), 'utf8').split('\n')[0]
    )
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('未取得隔离应用的网页检查端口')
    }
    await browserChecks(shell.page, info, 'M103', plan, { port, M103: { repo } })
  }
)

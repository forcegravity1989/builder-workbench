import { test } from '../../support/evidence'
import { withBrowserDocument } from '../../support/browser-document'
import { browserChecks, browserNotes, browserPlan } from '../../support/browser-sync-checks'

const icons = browserPlan({
  '01-site-a': ['打开站点 A', '网页和蓝色图标都已加载。', [], ['A 的初始真实文档与已解码图标']],
  '02-same-reload': [
    '刷新同一网页',
    '加载期间保留图标，完成后仍能解码。',
    ['icon/reload'],
    ['刷新发起第二次文档请求，图标身份未清空，完成后仍为蓝色']
  ],
  '03-cross-pending': [
    '先站内跳转，再访问转向 B 的链接',
    '同源保留蓝色图标，收到跨站重定向后在 B 响应前清除。',
    ['icon/same', 'icon/redirect'],
    ['站内跳转保持 A 图标', '收到真实跨站 302，目标未响应时已清除 A 图标']
  ],
  '04-cross-without-icon': [
    '放行 B 正文，暂缓新图标',
    '显示通用图标。',
    ['icon/redirect'],
    ['站点 B 首次显示通用图标且未冒用 A 图标']
  ],
  '05-cross-site-b-icon': [
    '放行 B 图标',
    '显示橙色图标，蓝色图标未重现。',
    ['icon/redirect'],
    ['站点 B 发布并真实解码橙色新图标']
  ]
})

test(
  'M098-01 · 刷新和站内跳转保留图标，跨站重定向先清除旧图标再显示新图标',
  {
    annotation: browserNotes(
      'M098',
      icons,
      '在同一标签检查导航各阶段的站点图标。',
      '两个隔离回环站点，第二站分开提供正文和图标。',
      '同源跳转核对事件记录和解码结果，截图在随后的跨站等待阶段。'
    )
  },
  async ({ workbenchPage }, info) => browserChecks(workbenchPage, info, 'M098', icons)
)

const tray = browserPlan({
  collapsed: [
    '保存一条意见，编辑并改为提问，收起托盘后点原编辑区',
    '网页在原编辑区收到真实点击。',
    ['collapse/hit'],
    ['收起后托盘主体原位置命中网页', '网页在原编辑区收到一次真实点击']
  ],
  'expanded-after': [
    '重新展开批注托盘',
    '正文、提问意图和原批注编号与收起前一致。',
    ['collapse/draft'],
    ['再次展开后的正文、意图和原批注列表一致']
  ]
})

const tools = browserPlan({
  抓取确认菜单: [
    '从宽窗组合菜单抓取正文',
    '出现可用的复制内容操作。',
    ['tools/wide'],
    ['实际抓取夹具后出现可用的复制内容动作']
  ],
  截图上绘制真实笔画: [
    '从组合菜单打开截图绘制并画一笔',
    '复制标注由禁用转为可用。',
    ['tools/wide'],
    ['真实笔画使复制标注由禁用变为可用']
  ]
})

for (const id of ['M148', 'M102']) {
  const collapse = id === 'M148'
  const plan = collapse ? tray : tools
  const title = collapse
    ? 'M148-01 · 收起批注托盘后网页可点击，重新展开保留草稿和意图'
    : 'M102-02 · 宽窗开启独立批注后仍可抓取正文和绘制截图'
  test(
    title,
    {
      annotation: browserNotes(
        id,
        plan,
        collapse
          ? '继续操作网页后回到未发送的意见。'
          : '保持独立按钮开启，用组合菜单操作同一网页。',
        '单窗格终端，无已打开的网页，回环页面只有一个测试段落。',
        collapse
          ? '编辑刚保存的一条批注，不发送。未测多条批注。'
          : '只验宽窗组合菜单，不写系统剪贴板，不验窄窗。'
      )
    },
    async ({ workbenchPage }, info) => {
      const marker = `测试段落 ${id}`
      await withBrowserDocument(
        '/note',
        () => `<main><p>${marker}</p></main>`,
        async (url) => {
          await browserChecks(workbenchPage, info, id, plan, {
            M096: { url, content: { 常用链接: marker } }
          })
        }
      )
    }
  )
}

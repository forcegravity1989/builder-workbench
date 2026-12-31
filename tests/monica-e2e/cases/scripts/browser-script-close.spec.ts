import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitestGroup } from '../../support/vitest-case'

const folder = 'src/renderer/src/components/browser-pane/host-guest/lifecycle'
const navigation = 'script navigation to about:blank auto-close'
const closing = 'closeBrowserPageAfterScriptBlankNavigation'

test(
  ...ruleCase(
    {
      id: 'M711630439982258099761952166974-01',
      title: '网页脚本转空白时只关对应页面，保留手动导航、登录中转和未发批注',
      scene: '测试网站完成操作后跳到空白地址，另有新标签、固定页和带批注的页面。',
      precondition: '使用现有导航事件和单页、多页状态样本，分别在加载完成和正文刚就绪时触发导航。',
      action: '核对发起关闭的条件，再核对单页、多页的关闭目标及保护条件',
      expected:
        '主页面就绪后脚本转空白才发起关闭。单页关标签，多页只关当前页。手输、子框架、登录中转和受保护页面保留，拒绝关闭仍更新地址。',
      conditions: [
        'close/single',
        'close/multiple',
        'protect/newTab',
        'protect/manual',
        'protect/frame',
        'protect/login',
        'protect/document',
        'protect/attach',
        'protect/recovery',
        'protect/error',
        'protect/pinned',
        'protect/notes',
        'protect/refused',
        'timing/ready',
        'timing/protected'
      ],
      scope:
        '分别核对真实导航判断与关闭命令，使用模拟事件和页面状态。未在桌面触发网站跳转，未验证合并后的停止和快照通知。'
    },
    async () => {
      test.setTimeout(315000)
      await verifyVitestGroup(
        `${folder}/browser-page-webview-navigation-handlers.test.ts`,
        [
          [
            navigation,
            'auto-closes a settled http(s) tab when page script navigates to about:blank'
          ],
          [navigation, 'does not close a newly opened blank New Tab'],
          [
            navigation,
            'protects docLocation, attach-pending, crash-recovery, and load-error states'
          ],
          [
            navigation,
            'protects OAuth/SSO intermediate navigation where a new http(s) load has not settled'
          ],
          [
            navigation,
            'protects user-initiated address bar navigation to about:blank and normal navigations away'
          ],
          [
            navigation,
            'ignores subframe about:blank and falls back to normal navigation when close is refused'
          ],
          [
            navigation,
            'auto-closes an http(s) page after dom-ready even before did-stop-loading finishes'
          ],
          [navigation, 'does not mark blank, load-error, or recovery pages settled on dom-ready']
        ],
        { timeoutMs: 150000 }
      )
      await verifyVitestGroup(
        `${folder}/browser-page-window-close.test.ts`,
        [
          [closing, 'closes the workspace browser tab for a single-page browser workspace'],
          [closing, 'closes only the page when the browser workspace has multiple pages'],
          [closing, 'refuses to close docLocation, pinned tabs, or tabs with unsent annotations']
        ],
        { timeoutMs: 150000 }
      )
      return '已加载和正文刚就绪的测试页均发出关闭请求。单页指向原标签，多页指向原页面。所有保护状态均未关闭，拒绝关闭时仍处理导航。'
    }
  )
)

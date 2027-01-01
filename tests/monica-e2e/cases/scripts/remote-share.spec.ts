import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M106-01',
      title: '分享远程页面时打包已授权的资源，无权读取的图片只留原引用',
      scene: '同一页面引用了允许读取的样式和图片，也引用了未开放目录的图片。',
      precondition:
        '模拟远程主机和分享服务。预览允许读取页面目录和样式所在目录，另放两条未授权的图片路径。',
      action: '检查发给分享服务的页面内容，再撤销预览授权并用原页面重新分享',
      expected:
        '页面带上样式中的字体、可读图片和脚本，保留两条未授权图片的原引用。撤销后不再读取远程文件。',
      conditions: ['remote/package'],
      scope: '核对发布请求中的页面内容和远程读取次数。未连接真实主机或分享服务，未换电脑打开链接。'
    },
    async () => {
      await verifyVitest(
        'src/main/artifacts/share-html-inline.test.ts',
        'inlineLocalHtmlAssets',
        'publishes only assets in the live preview on the matching runtime, including nested CSS'
      )
      return '请求中有内嵌字体、图片和脚本，两条未授权图片引用都保留。首次读取远程文件 5 次，换页面和撤销授权后均未增加，撤销后提交的是原始页面。'
    }
  )
)

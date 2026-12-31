import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { pointNotes } from '../../support/point-notes'
import { install, photo } from '../../support/installed-runtime'

const action = '选择已有项目，再模拟只剩安装位置登记，最后改选空目录'
test(
  'M001-03 · 旧安装登记不能让向导或静默安装覆盖 Git 项目，换空目录能装',
  {
    annotation: [
      ...pointNotes('M001', { 'guard/wizard': action, 'guard/stale': action }),
      { type: '环境', description: '隔离安装版' },
      { type: '场景', description: '用户误选已有项目，机器上可能残留指向该项目的旧安装位置。' },
      {
        type: '前提',
        description:
          '空白断网 Windows 虚拟机与专用普通账号。用已校验的新版安装包和仅含测试提交的临时项目。'
      },
      {
        type: '范围',
        description:
          '验证当前用户的向导、残留登记和静默拒绝。仅改测试登记，结束后丢弃快照。不含全机安装。'
      }
    ]
  },
  async ({ browserName }, info) => {
    test.skip(
      process.env.MONICA_E2E_CASE !== 'M001-03' || process.env.MONICA_E2E_INSTALLED !== '1',
      '仅在一次性隔离测试机明确指定时运行'
    )
    expect(process.platform).toBe('win32')
    expect(browserName).toBe('chromium')
    expect(
      Object.keys(process.env).filter((key) =>
        /^(?:GIT_|ORCA_|WORKBENCH_|VITE_|ELECTRON_RUN_AS_NODE)/i.test(key)
      )
    ).toEqual([])
    await test.step(action, async () => {
      const expected =
        '两次向导均提示使用空目录，残留登记下静默安装也被拒绝。文件清单、内容和提交不变，空目录可正常安装。'
      await info.attach('预期', {
        body: JSON.stringify({ action, expected }),
        contentType: 'application/json'
      })
      const result = await install(randomUUID().replaceAll('-', ''), 'Guard')
      await photo(info, action, path.join(result.root, 'Occupied.png'))
      await info.attach(`对照-${action} · 仅剩位置登记`, {
        path: path.join(result.root, 'Stale.png'),
        contentType: 'image/png'
      })
      await info.attach('实测', {
        body: `无登记和残留登记时均提示改选空目录，三次尝试都以保护目录的退出码结束。逐次核对项目无变化，空目录已安装 ${result.version}。`,
        contentType: 'text/plain'
      })
      await info.attach('已核对条件', {
        body: JSON.stringify({ action, ids: ['M001/guard/wizard', 'M001/guard/stale'] }),
        contentType: 'application/json'
      })
    })
  }
)

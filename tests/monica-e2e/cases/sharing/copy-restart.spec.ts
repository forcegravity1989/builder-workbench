import { createRequire } from 'node:module'
import { test, type Locator } from '@playwright/test'
import { pointNotes } from '../../support/point-notes'
import { withLocalDesktop } from '../../support/local-desktop'
import { verifyRuntimeListener } from '../../support/loopback'
import { observedStep } from '../../support/observed-step'

const load = createRequire(__filename)
const first = '生成仅本机链接，复制并与授权记录对照'
const again = '重启后从原行重新复制，再撤销测试链接'
test.use({ trace: 'off', video: 'off', screenshot: 'off' })
test(
  'M084-04 · 重启后能复制同一条未用链接，授权记录不增加',
  {
    annotation: [
      ...pointNotes('M084', { copy: [first, again] }),
      { type: '场景', description: '在分享前关闭 Monica，重新打开后仍想使用同一个访问地址。' },
      { type: '环境', description: '专用剪贴板' },
      {
        type: '前提',
        description:
          'Windows 一次性测试账号，系统密钥库可用，允许清空专用测试剪贴板，关闭剪贴板同步及历史。'
      },
      {
        type: '范围',
        description: '使用真实密钥库、剪贴板和重启后的授权记录，只拍列表标题。不代替同事首次连接。'
      }
    ]
  },
  async ({ browserName }, info) => {
    test.skip(
      browserName !== 'chromium' ||
        process.platform !== 'win32' ||
        process.env.MONICA_E2E_TEST_CLIPBOARD !== '1' ||
        process.env.MONICA_E2E_PRIVATE_DESKTOP !== '1',
      '需明确授权的隔离测试剪贴板'
    )
    const { copyLink } = load('../../../../.claude/skills/orca-sync-eval/sharing.mjs')
    await withLocalDesktop(info, async (shell) => {
      info.setTimeout(270000)
      const checked = new Set<string>()
      const shots = new Map<string, Buffer>()
      const events = new Set<string>()
      const pids = new Set([shell.pid])
      await verifyRuntimeListener(shell.userDataDir, shell.pid)
      // The sharing dialog can display a live pairing URL. Keep all payloads out of traces.
      await copyLink({
        get page() {
          return shell.page
        },
        step(stage: string) {
          info.annotations.push({ type: '阶段', description: stage })
        },
        async restart() {
          await shell.restart()
          pids.add(shell.pid)
          await verifyRuntimeListener(shell.userDataDir, shell.pid)
        },
        event(label: string) {
          events.add(label)
        },
        async attempt(_label: string, cleanup: () => Promise<void>) {
          await cleanup()
        },
        check(label: string, ok: boolean) {
          if (!ok || checked.has(label)) {
            throw new Error(`授权核对失败或重复 ${label}`)
          }
          checked.add(label)
        },
        async shot(key: string, group: Locator) {
          const heading = group.getByRole('heading', { name: /我分享出去的链接|Shared links/i })
          shots.set(key, await heading.screenshot({ animations: 'disabled' }))
          if (key === '首次授权') {
            if (!checked.has('复制的是已生成地址') || !checked.has('唯一授权')) {
              throw new Error('未核对首次复制和授权数量')
            }
            await observedStep(
              info,
              first,
              '复制的地址就是刚刚生成的地址，只有一条未使用记录。',
              '首次复制逐字匹配，只有一条未使用记录。',
              ['M084/copy'],
              shots.get('首次授权')!
            )
          }
          return true
        }
      })
      if (
        pids.size !== 3 ||
        !events.has('授权回收') ||
        !events.has('授权撤销审计') ||
        !checked.has('旧链接消失')
      ) {
        throw new Error('未能证实两次重启和测试授权回收')
      }
      if (!checked.has('重启保留原授权') || !checked.has('地址一致且未增授权')) {
        throw new Error('未核对重启后的地址与授权')
      }
      await observedStep(
        info,
        again,
        '地址、授权编号和创建时间与首次一致，清理后不保留测试授权。',
        '再次复制逐字匹配，唯一授权的编号和时间不变。撤销后再次启动，原链接取回为空。',
        ['M084/copy'],
        shots.get('重启后链接列表')!
      )
    })
  }
)

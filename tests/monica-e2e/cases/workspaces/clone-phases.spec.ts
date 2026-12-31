import path from 'node:path'
import os from 'node:os'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { execFile, spawn } from 'node:child_process'
import { test, expect } from '@playwright/test'
import { z } from 'zod'
import { reserveFreeLoopbackPort } from '../../../e2e/app-fixtures/headless-paired-runtime-host'
import { pointNotes } from '../../support/point-notes'
import { withLocalDesktop } from '../../support/local-desktop'
import { handleStatusNotice } from '../../support/status-notice'
import { observedStep } from '../../support/observed-step'

const load = createRequire(__filename)
const folder = '.claude/skills/orca-sync-eval'
const finish = '从项目墙克隆测试仓，等待百分比到 100%'
const enter = '等待 Git 退出并导入新项目'
const ready = '查看克隆窗口和新项目的提交'
const time = z.object({ at: z.number(), exit: z.number() })

test.use({ trace: 'off' })
test(
  'M026-01 · 克隆到 100% 仍显示收尾，Git 退出后导入，就绪才关窗',
  {
    annotation: [
      ...pointNotes('M026', {
        'phase/finish': finish,
        'phase/import': enter,
        'phase/ready': ready
      }),
      { type: '场景', description: '把包含大量小文件的仓库克隆到本机，区分收尾和导入阶段。' },
      { type: '环境', description: '本机克隆' },
      {
        type: '前提',
        description: 'Windows 中文隔离桌面，使用本轮创建的回环 Git 仓、空目标和独立 Git 事件日志。'
      },
      {
        type: '范围',
        description: '实际安装的 Git 负责克隆。不访问外网，阶段画面过短无法捕获时保留受阻。'
      }
    ]
  },
  async ({ browserName }, info) => {
    test.skip(
      browserName !== 'chromium' ||
        process.platform !== 'win32' ||
        process.env.MONICA_E2E_PRIVATE_DESKTOP !== '1',
      '需使用 Windows 隔离桌面'
    )
    info.setTimeout(600000)
    const temp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'monica-phase-')))
    const root = path.join(temp, 'fixture')
    const port = await reserveFreeLoopbackPort()
    const trace = path.join(temp, 'events.jsonl')
    try {
      await promisify(execFile)(
        process.execPath,
        [path.join(folder, 'fixtures.mjs'), root, String(port)],
        { windowsHide: true, timeout: 240000 }
      )
      const config = z
        .object({
          M026: z.object({
            url: z.literal(`http://127.0.0.1:${port}/demo.git`),
            folder: z.literal('demo'),
            head: z.string().regex(/^[0-9a-f]{40}$/),
            open: z.array(z.string()).min(1)
          })
        })
        .parse(JSON.parse(await readFile(path.join(root, 'machine.json'), 'utf8')))
      const service = spawn(process.execPath, [path.join(folder, 'serve.mjs'), root], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'inherit']
      })
      const exited = once(service, 'exit')
      try {
        const started = await Promise.race([
          once(service.stdout, 'data', { signal: AbortSignal.timeout(30000) }),
          exited
        ])
        expect(String(started[0])).toContain(`Fixtures listening on http://127.0.0.1:${port}`)
        service.stdout.resume()
        await withLocalDesktop(
          info,
          async ({ page }) => {
            info.setTimeout(600000)
            await handleStatusNotice(page)
            const button = page.locator('[data-workbench-onboard]')
            if (!(await button.isVisible())) {
              await page.getByRole('button', { name: '项目墙', exact: true }).click()
            }
            await expect(button).toBeVisible()
            const values = new Map<string, unknown>()
            const images = new Map<string, Buffer>()
            let current = '准备克隆'
            try {
              const cdp = await page.context().newCDPSession(page)
              try {
                await load('../../../../.claude/skills/orca-sync-eval/clone.mjs').clone(
                  {
                    page,
                    step(label: string) {
                      current = label
                      test.info().annotations.push({ type: '阶段', description: label })
                    },
                    async shot(label: string) {
                      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
                      images.set(label, Buffer.from(data, 'base64'))
                      return true
                    },
                    check(label: string, ok: boolean, detail: unknown) {
                      current = label
                      if (!ok || values.has(label)) {
                        throw new Error(`未取得正确且唯一的读数 ${label}`)
                      }
                      values.set(label, detail)
                    }
                  },
                  { ...config.M026, parent: path.join(root, 'clone-destination'), trace }
                )
              } finally {
                await cdp.detach()
              }
              const last = time
                .extend({ hundred: z.object({ at: z.number() }) })
                .parse(values.get('Git 完成提示'))
              const imported = time.parse(values.get('Git 退出后导入'))
              const result = z
                .object({
                  registered: z.literal(1),
                  head: z.literal(config.M026.head),
                  exit: z.number()
                })
                .parse(values.get('就绪后关窗'))
              expect(last.hundred.at).toBeLessThanOrEqual(last.at)
              expect(last.at).toBeLessThan(result.exit)
              expect(imported.at).toBeGreaterThanOrEqual(result.exit)
              await observedStep(
                info,
                finish,
                'Git 到达 100% 仍未退出时，窗口显示「正在完成克隆」。',
                `收尾提示出现在 Git 退出前 ${result.exit - last.at} 毫秒。`,
                ['M026/phase/finish'],
                images.get('finishing')!
              )
              await observedStep(
                info,
                enter,
                'Git 成功退出后开始显示「正在导入项目」，窗口仍打开。',
                `退出后 ${imported.at - result.exit} 毫秒进入导入阶段。`,
                ['M026/phase/import'],
                images.get('importing')!
              )
              await observedStep(
                info,
                ready,
                '新项目就绪后窗口关闭，登记一次，提交与源仓一致。',
                `窗口关闭，登记 ${result.registered} 次，源和副本均为 ${result.head.slice(0, 12)}。`,
                ['M026/phase/ready'],
                images.get('关窗后')!
              )
            } catch (error) {
              await info.attach('克隆中断位置', {
                body: JSON.stringify({
                  stage: current,
                  checked: [...values.keys()],
                  frames: [...images.keys()]
                }),
                contentType: 'application/json'
              })
              for (const [label, bytes] of images) {
                await info.attach(`中断前画面-${label}`, { body: bytes, contentType: 'image/png' })
              }
              throw error
            }
          },
          undefined,
          true,
          trace
        )
      } finally {
        if (service.exitCode === null && service.signalCode === null) {
          service.kill()
        }
        await exited
      }
    } finally {
      await rm(temp, { recursive: true, force: true, maxRetries: 5 })
    }
  }
)

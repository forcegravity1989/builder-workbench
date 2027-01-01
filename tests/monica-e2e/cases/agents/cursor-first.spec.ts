import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { projectTest as test } from '../../support/project-links'
import { pointNotes } from '../../support/point-notes'
import { handleStatusNotice } from '../../support/status-notice'
import { evidence } from '../../support/evidence'

const inspect = '首次打开 Cursor 设置检查系统证书变量'
const reply = '从新建标签菜单启动本机 Cursor，核对本轮回复和进程环境'
const key = 'M117/ca/first'
const env = process.env
const selected =
  process.platform === 'win32' &&
  env.MONICA_E2E_CASE === 'M117-04' &&
  env.MONICA_E2E_PRIVATE_DESKTOP === '1' &&
  env.MONICA_E2E_CURSOR_TEST === 'authorized-resigned-network'

test.use({ trace: 'off' })
test.describe('企业网络专机', () => {
  test.skip(!selected, '只在已确认重签和服务白名单的 Windows 专机显式运行')
  test(
    'M117-04 · 新配置在企业重签网络上启动本机 Cursor 并收到本轮回复',
    {
      annotation: [
        ...pointNotes('M117', { 'ca/first': [inspect, reply] }),
        { type: '环境', description: '企业网络专机' },
        {
          type: '场景',
          description: '首次打开设置，通过 Cursor 终端向指定测试服务发送一个随机拼接题。'
        },
        {
          type: '前提',
          description:
            '专机管理员已确认仅允许授权 Cursor 测试服务、系统信任对应重签证书。使用独立 MonicaE2E 本地账号、测试账号和指定散列的 cursor-agent.exe。'
        },
        {
          type: '范围',
          description:
            '控制程序只核对启动环境并运行实际 Cursor 的只读问答，未复制登录态。企业网络重签及测试账号由专机管理员确认，未验证其他网络、工具执行或交互模式。'
        }
      ]
    },
    async ({ workbenchPage: page, projects, electronApp }, info) => {
      test.setTimeout(180000)
      const user = os.userInfo().username
      if (
        !/^MonicaE2E[\w-]*$/i.test(user) ||
        env.MONICA_E2E_DISPOSABLE_USER !== `${env.COMPUTERNAME}\\${user}` ||
        env.USERDOMAIN?.toLowerCase() !== env.COMPUTERNAME?.toLowerCase() ||
        env.ORCA_E2E_RECORD_VIDEO === '1' ||
        env.ORCA_E2E_FORWARD_APP_LOGS === '1' ||
        Object.keys(env).some(
          (k) =>
            /^(NODE_USE_SYSTEM_CA|NODE_EXTRA_CA_CERTS|NODE_TLS_REJECT_UNAUTHORIZED|SSL_CERT_FILE|SSL_CERT_DIR|NODE_OPTIONS|CURSOR_CONFIG_DIR|CURSOR_.*(URL|HOST|ENDPOINT)|HTTPS?_PROXY|ALL_PROXY)$/i.test(
              k
            ) && env[k]
        )
      ) {
        throw new Error('测试账户、证书或路由前提不满足')
      }
      const hash = env.MONICA_E2E_CURSOR_SHA256
      const exe = env.MONICA_E2E_CURSOR_EXE
      if (!hash || !/^[a-f0-9]{64}$/.test(hash) || !exe || !/^[a-z]:\\/i.test(exe)) {
        throw new Error('未指定获准的 Cursor 程序和散列')
      }
      const home = realpathSync.native(await electronApp.evaluate(({ app }) => app.getPath('home')))
      expect(path.basename(home)).toBe('home')
      expect(path.dirname(path.dirname(home))).toBe(realpathSync.native(os.tmpdir()))
      const cwd = realpathSync.native(projects.A)
      const root = path.dirname(cwd)
      const nonce = randomUUID().replaceAll('-', '')
      const wrapper = path.join(__dirname, 'cursor-check.cjs')
      for (const file of [process.execPath, wrapper]) {
        if (!/^[a-z]:[a-z0-9_. \\-]+$/i.test(file) || !existsSync(file)) {
          throw new Error('控制程序路径不符合专机要求')
        }
      }
      await handleStatusNotice(page)
      await ensureTerminalVisible(page)
      await page.evaluate(
        async ({ node, wrapper, nonce }) => {
          const s = window.__store!.getState()
          await s.updateSettingsOrThrow({
            agentDefaultSurface: 'terminal',
            defaultTuiAgent: 'cursor',
            disabledTuiAgents: [],
            agentCmdOverrides: { cursor: `"${node}"` },
            agentDefaultArgs: { cursor: `"${wrapper}" ${nonce}` }
          })
          s.openSettingsTarget({ pane: 'agents', repoId: null })
          s.openSettingsPage()
        },
        { node: process.execPath, wrapper, nonce }
      )
      const proof = await evidence(page, info)
      try {
        const row = page
          .getByRole('button', { name: /^Cursor(?: Agent| CLI)?$/i })
          .and(page.locator('button[aria-controls][aria-expanded]'))
        await expect(row).toBeVisible()
        if ((await row.getAttribute('aria-expanded')) !== 'true') {
          await row.click()
        }
        const field = page
          .locator(`[id="${await row.getAttribute('aria-controls')}"]`)
          .getByRole('textbox', { name: /^(环境|Environment)$/ })
        await proof.check(
          inspect,
          'Cursor 只添加系统证书默认项，未设置额外证书。',
          field,
          async () => {
            await expect(field).toHaveValue('NODE_USE_SYSTEM_CA=1')
            await field.scrollIntoViewIfNeeded()
            expect(
              await page.evaluate(async () => {
                const settings = await window.api.settings.get()
                return {
                  applied: settings.cursorSystemCaEnvDefaultedOnWindows,
                  values: settings.agentDefaultEnv?.cursor
                }
              })
            ).toEqual({ applied: true, values: { NODE_USE_SYSTEM_CA: '1' } })
            return '界面和主进程均为 NODE_USE_SYSTEM_CA=1。'
          },
          [key]
        )
        await page.evaluate(() => window.__store!.getState().closeSettingsPage())
        await ensureTerminalVisible(page)
        await proof.check(
          reply,
          '实际 Cursor 继承系统证书变量并回复完整识别词，没有证书链错误。',
          page.locator('body'),
          async () => {
            writeFileSync(
              path.join(root, `${nonce}.request`),
              JSON.stringify({ exe, hash, home, cwd }),
              { flag: 'wx' }
            )
            await page
              .locator('button[data-contextual-tour-target="tab-create-menu"]:visible')
              .click()
            await page
              .getByRole('menuitem', { name: /Cursor/i })
              .first()
              .click()
            const result = path.join(root, `${nonce}.result`)
            await expect.poll(() => existsSync(result), { timeout: 115000 }).toBe(true)
            expect(JSON.parse(readFileSync(result, 'utf8'))).toEqual({
              ca: '1',
              response: nonce,
              sha256: hash
            })
            await expect
              .poll(() =>
                page.evaluate((nonce) => {
                  const state = window.__store!.getState()
                  const tab = state.tabsByWorktree[state.activeWorktreeId!]?.find(
                    (t) => t.launchAgent === 'cursor'
                  )
                  const manager = tab && window.__paneManagers?.get(tab.id)
                  const terminal =
                    manager?.getActivePane?.()?.terminal ?? manager?.getPanes?.()[0]?.terminal
                  if (!terminal) {
                    return false
                  }
                  const screen = terminal.buffer.active
                  return Array.from(
                    { length: screen.length },
                    (_, i) => screen.getLine(i)?.translateToString(true) ?? ''
                  )
                    .join('')
                    .includes(`CA reply ${nonce}`)
                }, nonce)
              )
              .toBe(true)
            return `本机 Cursor 返回本轮拼接结果 ${nonce}，终端与解析结果一致，未见证书链错误。`
          },
          [key]
        )
      } finally {
        await proof.close()
      }
    }
  )
})

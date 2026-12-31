import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { projectTest } from '../../support/project-links'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { requireOfflineVm } from '../../support/offline-windows-vm'
import { handleStatusNotice } from '../../support/status-notice'

const start = '从普通新建菜单点击安装 Claude，保持菜单打开至下载一半'
const retry = '断开文件传输，等待自动重试失败后再点重试，观察续传进度'
const id = 'M111/find/newSession'
const version = '0.0.71'
const half = 1024 * 1024
const asset = Buffer.concat([Buffer.alloc(half, 65), Buffer.alloc(half, 66)])
const range = `bytes=${half}-`

async function openMirror() {
  let first: ServerResponse | undefined
  let restored = false
  const requests: string[] = []
  const server = createServer((req, res) => {
    if (req.url === '/latest' || req.url === '/stable') {
      res.end(version)
      return
    }
    if (req.url === `/${version}/manifest.json`) {
      res.end(
        JSON.stringify({
          version,
          platforms: {
            'win32-x64': {
              binary: 'claude.exe',
              size: asset.length,
              checksum: createHash('sha256').update(asset).digest('hex')
            }
          }
        })
      )
      return
    }
    if (req.url !== `/${version}/win32-x64/claude.exe`) {
      res.writeHead(404).end()
      return
    }
    requests.push(req.headers.range ?? 'full')
    if (requests.length === 1 && !req.headers.range) {
      first = res
      res.writeHead(200, { 'Content-Length': asset.length })
      res.write(asset.subarray(0, half))
    } else if (restored && req.headers.range === range) {
      res.writeHead(206, {
        'Content-Length': half,
        'Content-Range': `bytes ${half}-${asset.length - 1}/${asset.length}`
      })
      // Never deliver an entire file, even if the test fails before Cancel.
      // Let the installer publish its saved offset before the next progress update.
      setTimeout(() => {
        if (!res.destroyed) {
          res.write(asset.subarray(half, half * 1.5))
        }
      }, 1000)
    } else {
      res.writeHead(503).end()
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('回环服务未就绪')
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    disconnect: () => first!.destroy(),
    recover: () => {
      restored = true
    },
    close: async () => {
      const closing = new Promise<void>((resolve) => server.close(() => resolve()))
      server.closeAllConnections()
      await closing
    }
  }
}

const test = projectTest.extend({
  workbenchAppExtraEnv: {
    WORKBENCH_SHELL: '1',
    VITE_WORKBENCH_SHELL: '1',
    ORCA_PRODUCT_NAME: 'Workbench'
  },
  registerPostElectronShutdownCleanup: async ({ registerPostElectronShutdownCleanup }, provide) => {
    requireOfflineVm('M111-05')
    expect(process.arch).toBe('x64')
    if (
      Object.entries(process.env).some(
        ([key, v]) =>
          v &&
          /^(https?_proxy|all_proxy|claude_.*|anthropic_.*|node_options|ssh_auth_sock|orca_cli_command|git_config_.*)$/i.test(
            key
          )
      )
    ) {
      throw new Error('需无代理、无自定义 Claude 目录的隔离环境')
    }
    await provide(registerPostElectronShutdownCleanup)
  }
})
test.use({ trace: 'off' })
test(
  'M111-05 · 从普通新建菜单启动 Claude 安装，断流后重试接着下载',
  {
    annotation: [
      ...pointNotes('M111', { 'find/newSession': [start, retry] }),
      { type: '环境', description: '离线命令行专机' },
      { type: '场景', description: '未装智能体时，从新建菜单发起安装并在断流后重试。' },
      {
        type: '前提',
        description:
          '断网 Windows x64 虚拟机，无已安装智能体和代理。仅将 Claude 发行请求转到回环服务。'
      },
      {
        type: '范围',
        description:
          '使用不可执行的测试数据。核对真实菜单、下载请求、磁盘片段和续传进度，传完前取消。不验证安装成功或启动聊天。'
      }
    ]
  },
  async ({ electronApp, workbenchPage: page }, info) => {
    const userData = await electronApp.evaluate(({ app }) => app.getPath('userData'))
    expect(path.basename(userData)).toMatch(/^workbench-e2e-userdata-/)
    const root = path.join(userData, 'agent-runtimes', 'claude')
    expect(path.dirname(realpathSync.native(userData))).toBe(realpathSync.native(os.tmpdir()))
    expect(existsSync(root) && readdirSync(root).length > 0).toBe(false)
    const partial = () => {
      const files = readdirSync(root).filter((name) => /^\.partial-[0-9a-f]{64}\.part$/.test(name))
      expect(files).toHaveLength(1)
      return readFileSync(path.join(root, files[0]!))
    }
    await handleStatusNotice(page)
    await ensureTerminalVisible(page)
    const row = page.getByRole('menuitem').filter({ hasText: /Claude/i })
    const progress = row.getByRole('progressbar')
    const button = (name: RegExp) => row.getByRole('button', { name })
    const proof = await evidence(page, info)
    const mirror = await openMirror()
    try {
      const redirect = await electronApp.evaluateHandle(({ session }, base) => {
        const desktop = session.defaultSession
        const original = desktop.fetch
        const prefix = 'https://downloads.claude.ai/claude-code-releases/'
        desktop.fetch = (input, init) => {
          if (typeof input === 'string' && input.startsWith(prefix)) {
            return original.call(desktop, `${base}/${input.slice(prefix.length)}`, init)
          }
          return original.call(desktop, input, init)
        }
        return {
          restore: () => {
            desktop.fetch = original
          }
        }
      }, mirror.url)
      try {
        await proof.check(
          start,
          '菜单仍开着，收到该版本首次完整请求，进度到达一半。',
          row,
          async () => {
            await page
              .locator('button[data-contextual-tour-target="tab-create-menu"]:visible')
              .click()
            const install = button(/^(安装|Install)$/i)
            await expect(install).toBeVisible({ timeout: 30000 })
            expect(mirror.requests).toEqual([])
            requireOfflineVm('M111-05')
            await install.click()
            await expect(progress).toBeVisible({ timeout: 30000 })
            await expect
              .poll(async () => Number(await progress.getAttribute('aria-valuenow')))
              .toBeGreaterThan(0)
            await expect.poll(() => partial().length).toBe(half)
            expect(mirror.requests).toEqual(['full'])
            expect(partial().equals(asset.subarray(0, half))).toBe(true)
            return '菜单显示进度，磁盘已写入 50%，已落盘的首段内容与测试数据一致。'
          },
          [id]
        )
        await proof.check(
          retry,
          '自动和手动重试都从原片段末尾继续，菜单进度越过一半，磁盘写入 75%。',
          row,
          async () => {
            mirror.disconnect()
            const again = button(/^(重试|再试一次|Try again)$/i)
            await expect(again).toBeVisible({ timeout: 60000 })
            const before = mirror.requests.length
            expect(before).toBeGreaterThan(1)
            expect(mirror.requests.slice(1)).toEqual(Array(before - 1).fill(range))
            expect(partial().equals(asset.subarray(0, half))).toBe(true)
            requireOfflineVm('M111-05')
            mirror.recover()
            await again.click()
            await expect(progress).toBeVisible({ timeout: 30000 })
            await expect
              .poll(async () => Number(await progress.getAttribute('aria-valuenow')))
              .toBeGreaterThan(50)
            await expect.poll(() => partial().length).toBe(half * 1.5)
            expect(mirror.requests.slice(before)).toEqual([range])
            expect(partial().equals(asset.subarray(0, half * 1.5))).toBe(true)
            return '重试从偏移 1048576 接收 206 响应，前后两段连续写入，未重复首段。'
          },
          [id]
        )
        await button(/^(取消|Cancel)$/i).click()
        await expect(row).toContainText(/已取消安装|Installation cancelled/i)
        await expect(progress).toHaveCount(0)
      } finally {
        await redirect.evaluate((s) => s.restore())
      }
    } finally {
      await mirror.close()
      await proof.close()
    }
  }
)

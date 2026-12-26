import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, _electron } from '@stablyai/playwright-test'
import { getWorkbenchElectronLaunchArgs } from '../../../e2e/app-fixtures/workbench-launch-args'
import {
  closeElectronAppForE2E,
  forceQuitElectronAppForE2E
} from '../../../e2e/app-fixtures/electron-process-shutdown'
import {
  assertElectronResolvedIsolatedHome,
  createElectronHomeIsolation
} from '../../../e2e/desktop/electron-fixtures/electron-home-isolation'
import { evidence, test } from '../../support/evidence'
import { startProviderIconProxy } from '../../support/provider-icon-proxy'

const providerName = 'Open Router Icon Fixture'

async function openAccounts(page: Page) {
  await page.waitForFunction(() => Boolean(window.__store))
  await page.evaluate(() => {
    const state = window.__store!.getState()
    state.openSettingsTarget({ pane: 'accounts', repoId: null })
    state.openSettingsPage()
  })
  await expect(page.getByRole('heading', { name: '模型提供商', exact: true })).toBeVisible()
}

async function restartAt(profile: string) {
  const { ELECTRON_RUN_AS_NODE: _unused, ...inheritedEnv } = process.env
  void _unused
  const home = createElectronHomeIsolation({
    inheritedEnv,
    launchEnv: {},
    extraEnv: {},
    userDataDir: profile
  })
  const app = await _electron.launch({
    args: getWorkbenchElectronLaunchArgs(join(process.cwd(), 'out/main/index.js'), false),
    env: {
      ...home.env,
      NODE_ENV: 'development',
      WORKBENCH_SHELL: '1',
      VITE_WORKBENCH_SHELL: '1',
      ORCA_PRODUCT_NAME: 'Workbench',
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_E2E_HEADLESS: '1'
    }
  })
  try {
    assertElectronResolvedIsolatedHome(await app.evaluate(({ app }) => app.getPath('home')), home)
    return app
  } catch (error) {
    await closeElectronAppForE2E(app, app.process())
    throw error
  }
}

test(
  'M233-01 · 自定义提供商图标保存后重启可读回',
  {
    annotation: [
      { type: '模块', description: '智能体与历史 / 自定义模型提供商图标' },
      { type: '改动类型', description: 'Monica 功能扩展' },
      {
        type: '场景',
        description: '用户上传图标并保存，取消改动不影响记录，重启仍显示同一张图标。'
      },
      {
        type: '改动依据',
        description:
          'docs/05-features/agent-model-connection/spec.md 的 AMC-06；图标保存与模型接入分开。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description:
          '隔离的 Monica 档案、临时本机代理及 HTTPS 图片站点和合成 SVG，不使用个人证书、配置或密钥。'
      },
      {
        type: '范围',
        description:
          '核对编辑器、配置的 HTTP 代理、SVG 静态转换、禁止内网取图、取消、私有文件和新进程读回；不访问真实供应商或安装 CLI。'
      }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    let connections = 0
    const server = createServer((_request, response) => {
      response
        .writeHead(200, { 'Content-Type': 'image/svg+xml' })
        .end('<svg xmlns="http://www.w3.org/2000/svg"/>')
    })
    server.on('connection', () => {
      connections++
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (typeof address !== 'object' || !address) {
      throw new Error('Cannot start the loopback picture fixture')
    }
    const forbidden = `https://127.0.0.1:${address.port}/v1`
    const providerFile = join(
      await electronApp.evaluate(({ app }) => app.getPath('home')),
      '.monica',
      'agent-model-connection',
      'providers.json'
    )
    const profile = await electronApp.evaluate(({ app }) => app.getPath('userData'))
    const proof = await evidence(page, info)
    const rowOn = (view: Page) => view.getByRole('button', { name: new RegExp(providerName) })
    const editor = page.getByRole('dialog')
    const pick = async (label: string) => {
      await editor.getByRole('button', { name: '设置图标' }).click()
      await page.getByRole('menuitem', { name: label, exact: true }).click()
    }
    const mark = editor.getByRole('img', { name: '图标预览：图片' }).locator('img')
    const proxy = await startProviderIconProxy()
    let savedImage = ''
    try {
      await openAccounts(page)
      await page.getByRole('combobox', { name: '添加模型提供商' }).click()
      await page.getByRole('option', { name: '自定义提供商' }).click()
      await editor.getByRole('textbox', { name: '提供商名称' }).fill(providerName)
      const baseUrl = editor.getByRole('textbox', { name: 'Base URL' })
      const setIcon = editor.getByRole('button', { name: '设置图标' })
      const menu = page.getByRole('menu')
      const auto = menu.getByRole('menuitem', { name: '自动获取网站图标', exact: true })
      const reason = '先为当前协议填写 HTTPS Base URL'
      const tooltip = page.getByRole('tooltip').filter({ hasText: reason })
      await proof.check(
        '仅在禁用时查看自动取图原因',
        '禁用原因不占菜单行，悬停或方向键聚焦才出现，不能启动取图',
        menu,
        async () => {
          await setIcon.click()
          await expect(auto).toBeDisabled()
          await expect(menu.getByText(reason, { exact: true })).toHaveCount(0)
          await expect(tooltip).toHaveCount(0)
          await expect(menu.getByRole('menuitem')).toHaveCount(4)
          await expect(menu.getByRole('menuitem', { name: '指定图标 URL' })).toHaveCount(0)
          await auto.hover()
          await expect(tooltip).toBeVisible()
          await auto.click({ force: true })
          await expect(menu).toBeVisible()
          await page.mouse.move(0, 0)
          await expect(tooltip).not.toBeVisible()
          await page.keyboard.press('Home')
          await page.keyboard.press('ArrowDown')
          await expect(auto).toBeFocused()
          await expect(tooltip).toBeVisible()
          await page.keyboard.press('Enter')
          await expect(menu).toBeVisible()
          await expect(page.getByText('正在获取图标')).not.toBeVisible()
          return '菜单仅四项；悬停和方向键可查看禁用原因，点击或按 Enter 均未取图'
        }
      )
      await page.keyboard.press('ArrowDown')
      await expect(menu.getByRole('menuitem', { name: '上传图片' })).toBeFocused()
      await expect(tooltip).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(menu).not.toBeVisible()
      await baseUrl.fill('https://api.example.com/v1')
      await setIcon.click()
      await expect(auto).toBeEnabled()
      await auto.hover()
      await expect(auto).not.toHaveAccessibleDescription(reason)
      await expect(tooltip).not.toBeVisible()
      await page.keyboard.press('Escape')
      await proof.check(
        '上传本机 SVG',
        '编辑器显示静态 PNG 预览，图标尚未保存',
        editor,
        async () => {
          const file = page.waitForEvent('filechooser')
          await pick('上传图片')
          await (
            await file
          ).setFiles({
            name: 'fixture.svg',
            mimeType: 'image/svg+xml',
            buffer: Buffer.from(
              `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="8" fill="#397986"/><image href="http://127.0.0.1:${address.port}/external.svg" width="20" height="20"/></svg>`
            )
          })
          await expect(mark).toHaveAttribute('src', /^data:image\/png;base64,/u)
          await expect(rowOn(page)).toHaveCount(0)
          expect(connections).toBe(0)
          return '预览为 PNG；列表还没有该提供商，SVG 未加载外部资源'
        }
      )
      await proof.check(
        '用已保存的 HTTP 代理获取图标',
        '经本机测试代理和正常 TLS 校验取得图标，替换草稿中的预览',
        editor,
        async () => {
          await electronApp.evaluate((_electron, cert) => {
            const tls = process.getBuiltinModule('node:tls')!
            tls.setDefaultCACertificates([...tls.getCACertificates('default'), cert])
          }, proxy.cert)
          const configured = await page.evaluate(
            (httpProxyUrl) => window.api.settings.set({ httpProxyUrl, httpProxyBypassRules: '' }),
            proxy.proxyUrl
          )
          expect(configured.httpProxyUrl).toBe(proxy.proxyUrl)
          const previous = await mark.getAttribute('src')
          expect(previous).toMatch(/^data:image\/png;base64,/u)
          await baseUrl.fill(proxy.baseUrl)
          await pick('自动获取网站图标')
          await expect(mark).not.toHaveAttribute('src', previous!)
          await expect(mark).toHaveAttribute('src', /^data:image\/png;base64,/u)
          expect(proxy.originRequests.map(({ path }) => path)).toEqual(['/', '/logo.svg'])
          for (const { headers } of proxy.originRequests) {
            expect(headers.cookie).toBeUndefined()
            expect(headers.authorization).toBeUndefined()
            expect(headers['proxy-authorization']).toBeUndefined()
          }
          return '代理转发首页和图片请求，源站未收到 Cookie 或认证头；预览更新为新的本地 PNG'
        }
      )
      await proof.check(
        '拒绝内网图标后保存',
        '内网取图失败，原图标不变，提供商仍可保存',
        editor,
        async () => {
          savedImage = (await mark.getAttribute('src')) ?? ''
          await baseUrl.fill(forbidden)
          const forbiddenDestination = new URL(forbidden).host
          await pick('自动获取网站图标')
          await expect(
            page.getByText(/未获取到网站图标，已保留当前图标，可重试或上传图片/u)
          ).toBeVisible()
          await expect(mark).toHaveAttribute('src', savedImage)
          expect(connections).toBe(0)
          expect(proxy.destinations).not.toContain(forbiddenDestination)
          await baseUrl.fill('https://api.example.com/v1')
          await expect(editor.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
          return '失败提示可上传图片；原 PNG 与保存按钮保留，回环服务未收到请求'
        }
      )
      await editor.getByRole('button', { name: '保存', exact: true }).click()
      await expect(rowOn(page).locator('img')).toHaveAttribute('src', savedImage)
      const savedFile = await readFile(providerFile, 'utf8')
      expect(savedFile).toContain(savedImage)
      expect(savedFile).not.toContain(forbidden)
      await rowOn(page).click()
      await pick('自动生成图标')
      await expect(editor.getByRole('img', { name: '图标预览：OR' })).toBeVisible()
      await editor.getByRole('button', { name: '取消', exact: true }).click()
      await expect(rowOn(page).locator('img')).toHaveAttribute('src', savedImage)
      expect(await readFile(providerFile, 'utf8')).toBe(savedFile)
      await page.evaluate(() => window.api.settings.set({ httpProxyUrl: '' }))
    } finally {
      await proof.close()
      proxy.close()
      server.close()
    }
    const previousPid = electronApp.process().pid
    await forceQuitElectronAppForE2E(electronApp)
    const next = await restartAt(profile)
    try {
      expect(next.process().pid).not.toBe(previousPid)
      const reopened = await next.firstWindow({ timeout: 45000 })
      await openAccounts(reopened)
      const check = await evidence(reopened, info)
      try {
        await check.check(
          '从新进程读回已保存图标',
          '列表显示同一份 PNG，不需要源 SVG 或源 URL',
          rowOn(reopened),
          async () => {
            await expect(rowOn(reopened).locator('img')).toHaveAttribute('src', savedImage)
            expect(await readFile(providerFile, 'utf8')).toContain(savedImage)
            return '新进程的列表与私有文件使用同一份本机 PNG'
          }
        )
      } finally {
        await check.close()
      }
    } finally {
      await closeElectronAppForE2E(next, next.process())
    }
  }
)

import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { handleStatusNotice } from '../../support/status-notice'
import { notes } from '../../support/version-projects'

const gate = '生成诊断文件，在打开预览前检查发送按钮'
const content = '打开诊断预览，按标记核对失败阶段、凭据及身份字段'

test(
  'M158-02 · 打开脱敏的诊断文件后才能发送',
  notes(
    'M158',
    { 'preview/gate': [gate, content], 'preview/content': content },
    '在隐私与遥测页核对近期失败记录，阅后放弃。',
    'Windows 或 macOS 隔离配置允许生成诊断包，追踪文件写入合成记录。',
    '读取应用交给系统打开的实际文件。替代系统查看器并阻断上传，未验收件端。'
  ),
  async ({ workbenchPage: page, electronApp }, info) => {
    test.skip(process.platform === 'linux', 'Linux 使用独立系统打开程序')
    await handleStatusNotice(page)
    const status = await page.evaluate(() => window.api.diagnostics.getStatus())
    expect(status.bundleEnabled, status.disabledReason).toBe(true)
    const viewer = await electronApp.evaluateHandle(({ app, shell, ipcMain }) => {
      const root = process.env.ORCA_E2E_USER_DATA_DIR
      if (!root || app.isPackaged || app.getPath('userData') !== root) {
        throw new Error('必须使用隔离工作树')
      }
      ipcMain.removeHandler('diagnostics:uploadBundle')
      const paths: string[] = []
      const state = { root, temp: app.getPath('temp'), paths }
      shell.openPath = async (path) => {
        state.paths.push(path)
        return ''
      }
      return state
    })
    const { root, temp } = await viewer.evaluate((s) => s)
    expect(status.traceFilePath).toBe(join(root, 'logs', 'main.trace.ndjson'))
    const marker = randomUUID()
    const attributes = {
      marker,
      stage: 'resolve-workspace',
      token: randomUUID(),
      distinct_id: randomUUID(),
      install_id: randomUUID()
    }
    const record = {
      ts: new Date().toISOString(),
      name: 'fixture.failure',
      status: 'error',
      attributes
    }
    await mkdir(dirname(status.traceFilePath), { recursive: true })
    await appendFile(status.traceFilePath, `${JSON.stringify(record)}\n`)
    const proof = await evidence(page, info)
    try {
      const section = page.locator('[data-settings-section="privacy"]')
      const send = section.getByRole('button', { name: /^(发送给支持团队|Send to support)$/i })
      const open = section.getByRole('button', { name: /^(打开查看文件|Open review file)$/i })
      await proof.check(
        gate,
        '文件已生成，打开按钮可用，发送按钮不可用。',
        section,
        async () => {
          await page
            .getByRole('navigation', { name: 'Monica 导航' })
            .getByRole('button', { name: /^(设置|Settings)$/i })
            .click()
          await page
            .locator('[data-settings-sidebar]')
            .getByText(/^(隐私与遥测|Privacy & Telemetry)$/i)
            .click()
          await section
            .getByRole('button', { name: /^(创建诊断文件|Create diagnostic file)$/i })
            .click()
          await expect(open).toBeEnabled()
          await expect(send).toBeVisible()
          await expect(send).toBeDisabled()
          expect(await viewer.evaluate((s) => s.paths)).toEqual([])
          return '生成后可打开预览，发送按钮仍禁用。'
        },
        ['M158/preview/gate']
      )
      await proof.check(
        content,
        '打开后可发送，预览保留标记和阶段，不含三个敏感值。',
        section,
        async () => {
          await open.click()
          await expect(send).toBeEnabled()
          const paths = await viewer.evaluate((s) => s.paths)
          expect(paths).toHaveLength(1)
          expect(dirname(paths[0])).toBe(join(temp, 'orca-diagnostic-bundle-previews'))
          const text = await readFile(paths[0], 'utf8')
          const rows = text.split('\n').filter((line) => line.includes(marker))
          expect(rows).toHaveLength(1)
          expect(JSON.parse(rows[0])).toMatchObject({
            name: 'fixture.failure',
            status: 'error',
            attributes: { marker, stage: attributes.stage }
          })
          for (const value of [attributes.token, attributes.distinct_id, attributes.install_id]) {
            expect(text.includes(value)).toBe(false)
          }
          return '预览中仅一条匹配的失败记录，阶段与标记一致，合成凭据和两项身份值均未出现。'
        },
        ['M158/preview/gate', 'M158/preview/content']
      )
      await section.getByRole('button', { name: /^(放弃|Discard)$/i }).click()
      await expect(open).toBeHidden()
    } finally {
      await proof.close()
    }
  }
)

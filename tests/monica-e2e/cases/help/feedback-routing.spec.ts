import type { FeedbackSubmitArgs } from '../../../../src/shared/feedback/feedback-submit-contract'
import type { CrashReportSubmitArgs } from '../../../../src/shared/crash-reporting/crash-reporting'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { handleStatusNotice } from '../../support/status-notice'

const help = '从帮助提交合成图片和测试文字，核对本地请求'
const details = '展开旧版崩溃样本的详情'
const crash = '取消附加诊断日志后提交崩溃说明，核对本地请求'
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPw8/sPAAKJAZxVVceKAAAAAElFTkSuQmCC',
  'base64'
)

test(
  'M016-01 · 区分带图反馈和不附日志的旧版崩溃报告',
  {
    annotation: [
      ...pointNotes('M016', { 'route/requests': [help, crash], 'brand/crash': details }),
      { type: '环境', description: '本机工作树' },
      { type: '场景', description: '运行版本与出错版本不同，帮助反馈附图，崩溃说明不附日志。' },
      { type: '前提', description: '仅用合成样本，发送前替换当前测试进程的两个提交处理函数。' },
      { type: '范围', description: '检查界面及请求内容，未调用 WeLink 或检查真实收件端。' }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    await handleStatusNotice(page)
    const version = await page.evaluate(() => window.api.updater.getVersion())
    const old = '0.0.73'
    expect(version).not.toBe(old)
    const inbox = await electronApp.evaluateHandle(({ app, ipcMain }, appVersion) => {
      if (app.isPackaged || !process.env.ORCA_E2E_USER_DATA_DIR) {
        throw new Error('必须使用隔离工作树')
      }
      const report = {
        id: 'old-crash',
        source: 'child',
        status: 'dismissed',
        createdAt: '2026-11-12T01:00:00Z',
        processType: 'renderer',
        reason: 'crashed',
        exitCode: 5,
        appVersion,
        platform: 'win32',
        osRelease: '10',
        arch: 'x64',
        electronVersion: '43',
        chromeVersion: '150',
        details: { surface: 'fixture' }
      }
      const rows: { help: { text: string; images: number[][] }[]; crash: CrashReportSubmitArgs[] } =
        { help: [], crash: [] }
      for (const name of [
        'feedback:submit',
        'crashReports:submit',
        'crashReports:getLatestReport',
        'gh:viewer'
      ]) {
        ipcMain.removeHandler(name)
      }
      ipcMain.handle('gh:viewer', () => null)
      ipcMain.handle('crashReports:getLatestReport', () => report)
      ipcMain.handle('feedback:submit', (_event, args: FeedbackSubmitArgs) => {
        rows.help.push({
          text: args.feedback,
          images: (args.images ?? []).map((item) => Array.from(item.data))
        })
        return { ok: true, imagesDelivered: true }
      })
      ipcMain.handle('crashReports:submit', (_event, args: CrashReportSubmitArgs) => {
        rows.crash.push(args)
        return { ok: true, report }
      })
      return rows
    }, old)
    const proof = await evidence(page, info)
    try {
      const dialog = page.getByRole('dialog')
      const body = page.locator('body')
      await proof.check(
        help,
        '只有普通反馈带图，保留原图字节、标记和当前版本。',
        body,
        async () => {
          await page.getByRole('button', { name: /^(帮助|Help)$/i }).click()
          await page.getByRole('menuitem', { name: /发送反馈|Send Feedback/i }).click()
          const field = dialog.locator('textarea')
          await expect(field).toHaveValue(/Monica:/)
          await field.press('ControlOrMeta+Home')
          await field.pressSequentially('test-help-16')
          await dialog
            .locator('input[type=file]')
            .setInputFiles({ name: 'test.png', mimeType: 'image/png', buffer: image })
          await expect(dialog.getByRole('img', { name: 'test.png' })).toBeVisible()
          await proof.screen('提交前带图反馈')
          await dialog.getByRole('button', { name: /^(发送|Send)$/i }).click()
          await expect(dialog).toBeHidden()
          const rows = await inbox.evaluate((s) => s)
          expect(rows.help).toHaveLength(1)
          expect(rows.help[0].text).toContain('test-help-16')
          expect(rows.help[0].text).toContain(`Monica: ${version}`)
          expect(rows.help[0].images).toEqual([Array.from(image)])
          expect(rows.crash).toHaveLength(0)
          return '普通反馈含当前 Monica 版本、标记和相同图片，崩溃提交为零。'
        },
        ['M016/route/requests']
      )
      await proof.check(
        details,
        '显示 Monica 和样本的出错版本，区别于当前版本。',
        dialog,
        async () => {
          const win = await electronApp.browserWindow(page)
          await win.evaluate((w) => w.webContents.send('ui:openCrashReport'))
          await dialog.getByText(/^(详情|Details)$/i).click()
          await expect(dialog.getByText(/Monica\s+0\.0\.73/).first()).toBeVisible()
          return `详情显示 Monica ${old}，与当前运行版号不同。`
        },
        ['M016/brand/crash']
      )
      await proof.check(
        crash,
        '仅提交一次对应样本和说明，不含图，明确禁止附加诊断日志。',
        body,
        async () => {
          await dialog.locator('textarea').fill('test-crash-16')
          const check = dialog.locator('#crash-report-attach-diagnostics')
          await expect(check).toBeChecked()
          await check.click()
          await expect(check).not.toBeChecked()
          await proof.screen('提交前不附日志')
          await dialog.getByRole('button', { name: /^(发送报告|Send report)$/i }).click()
          await expect(dialog).toBeHidden()
          const rows = await inbox.evaluate((s) => s)
          expect(rows.crash).toHaveLength(1)
          expect(rows.crash[0]).toMatchObject({
            reportId: 'old-crash',
            notes: 'test-crash-16',
            includeDiagnosticLogs: false
          })
          expect(rows.crash[0]).not.toHaveProperty('images')
          expect(rows.help).toHaveLength(1)
          expect(rows.help[0].images).toEqual([Array.from(image)])
          return '一次崩溃请求使用旧版样本，日志开关为关且不含图片。先前反馈仍保留原图。'
        },
        ['M016/route/requests']
      )
    } finally {
      await proof.close()
    }
  }
)

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { it, expect, vi } from 'vitest'
import type * as client from '../workbench/reporting/welink-onebox-client'
import type { IpcHandleListener } from './lazy-ipc-handle-group'
import { registerDiagnosticsHandlers } from './diagnostics'
import { diagnosticsBundleFileName } from '../workbench/reporting/report-submission'

const mock = vi.hoisted(() => ({
  profile: '',
  collect: vi.fn(),
  confirm: vi.fn(),
  open: vi.fn(),
  upload: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getPath: () => mock.profile, getVersion: () => '1.0.0' },
  dialog: { showMessageBox: mock.confirm },
  ipcMain: {}
}))
vi.mock('../observability', () => ({
  getDiagnosticsStatus: () => ({ bundleEnabled: true }),
  collectDiagnosticBundle: mock.collect
}))
vi.mock('../observability/diagnostic-upload-endpoint', () => ({
  resolveDiagnosticOrcaChannel: () => 'dev'
}))
vi.mock('../system-default-open-path', () => ({ openPathWithSystemDefault: mock.open }))
vi.mock('../preflight/agent-detection', () => ({
  runPreflightCheck: async () => ({ welink: { installed: true, authenticated: true } })
}))
vi.mock('../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => mock.profile
}))
vi.mock('../workbench/reporting/welink-onebox-client', async (importOriginal) => ({
  ...(await importOriginal<typeof client>()),
  ensureReportFolder: async () => '555',
  uploadReportFile: mock.upload
}))

it('only sends the reviewed diagnostic bundle after confirmation and saves its file receipt', async () => {
  mock.profile = mkdtempSync(join(tmpdir(), 'monica-consent-'))
  const handlers = new Map<string, IpcHandleListener>()
  registerDiagnosticsHandlers({ handle: (channel, listener) => handlers.set(channel, listener) })
  function invoke(name: string, ...args: unknown[]) {
    const handler = handlers.get(`diagnostics:${name}`)
    if (!handler) {
      throw new Error(`Missing diagnostic handler: ${name}`)
    }
    // The handlers do not consume any event properties.
    return handler(Object.create(null), ...args)
  }
  const receipt = (id: string) => join(mock.profile, 'workbench-diagnostic-receipts', `${id}.json`)
  const canceled = randomUUID(),
    confirmed = randomUUID()
  const delivered: string[] = []
  const openedFiles: string[] = []
  mock.open.mockImplementation((file: string, opened: () => void) => {
    openedFiles.push(readFileSync(file, 'utf8'))
    opened()
    return ''
  })
  mock.upload.mockImplementation(
    async (_route: unknown, _space: string, _folder: string, file: string, name: string) => {
      expect(name).toBe(diagnosticsBundleFileName(confirmed))
      delivered.push(readFileSync(file, 'utf8'))
      return '777'
    }
  )
  const preview = async (id: string) => {
    const payload = `${JSON.stringify({ marker: id })}\n`
    mock.collect.mockResolvedValueOnce({
      bundleSubmissionId: id,
      spanCount: 1,
      bytes: Buffer.byteLength(payload),
      payload
    })
    expect(await invoke('collectBundle')).toMatchObject({ bundleSubmissionId: id })
    const number = openedFiles.length + 1
    await invoke('openBundlePreview', id)
    expect(openedFiles).toHaveLength(number)
    expect(openedFiles.at(-1)).toBe(payload)
    return openedFiles.at(-1)
  }
  try {
    let approve: (() => void) | undefined
    mock.confirm.mockResolvedValueOnce({ response: 1 }).mockImplementationOnce(
      () =>
        new Promise<{ response: number }>((resolve) => {
          approve = () => resolve({ response: 0 })
        })
    )
    await preview(canceled)
    expect(await invoke('uploadBundle', canceled)).toEqual({ canceled: true })
    expect(mock.confirm).toHaveBeenCalledOnce()
    expect(mock.upload).not.toHaveBeenCalled()
    expect(existsSync(receipt(canceled))).toBe(false)
    const approved = await preview(confirmed)
    const pending = Promise.resolve(invoke('uploadBundle', confirmed))
    await vi.waitFor(() => expect(mock.confirm).toHaveBeenCalledTimes(2))
    try {
      for (const [index, id] of [canceled, confirmed].entries()) {
        expect(mock.confirm.mock.calls[index][0]).toMatchObject({
          cancelId: 1,
          detail: expect.stringContaining(id)
        })
      }
      expect(mock.upload).not.toHaveBeenCalled()
      expect(existsSync(receipt(confirmed))).toBe(false)
    } finally {
      approve?.()
    }
    await expect(pending).resolves.toEqual({ ticketId: confirmed })
    expect(mock.confirm).toHaveBeenCalledTimes(2)
    expect(mock.upload).toHaveBeenCalledOnce()
    expect(delivered).toEqual([approved])
    expect(JSON.parse(readFileSync(receipt(confirmed), 'utf8'))).toMatchObject({ fileId: '777' })
    expect(existsSync(receipt(canceled))).toBe(false)
  } finally {
    await invoke('discardBundlePreview', canceled)
    await invoke('discardBundlePreview', confirmed)
    rmSync(mock.profile, { recursive: true, force: true })
  }
})

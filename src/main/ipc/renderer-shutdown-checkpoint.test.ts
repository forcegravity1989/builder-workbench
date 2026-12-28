import { expect, it, vi } from 'vitest'
import { registerRendererShutdownCheckpointHandler } from './renderer-shutdown-checkpoint'

type Sender = { id: number; mainFrame: object }
type Event = { sender: Sender; senderFrame: object; returnValue?: unknown }
const ipc = vi.hoisted(() => ({
  on: vi.fn<(channel: string, stage: (event: Event, capture: unknown) => void) => void>(),
  handle: vi.fn<(channel: string, wait: (event: Event) => Promise<{ ok: boolean }>) => void>()
}))
vi.mock('electron', () => ({ ipcMain: ipc }))
vi.mock('../window/app-window-registry', () => ({
  hasFullTrustWindow: () => true,
  windowOfSender: ({ id }: Sender) => ({
    trust: 'full',
    windowKey: String(id),
    windowKind: 'project',
    webContentsId: id
  })
}))

it('keeps concurrent shutdown durability results with the window and frame that staged them', async () => {
  const first = Promise.withResolvers<{ ok: boolean }>()
  registerRendererShutdownCheckpointHandler({
    stage: (_capture, key) => ({
      staged: { ok: true },
      durable: key === '1' ? first.promise : Promise.resolve({ ok: true })
    })
  })
  const stage = ipc.on.mock.calls[0]![1]
  const wait = ipc.handle.mock.calls[0]![1]
  const a = { id: 1, mainFrame: {} }
  const b = { id: 2, mainFrame: {} }
  const source = { sender: a, senderFrame: a.mainFrame }
  const peer = { sender: b, senderFrame: b.mainFrame }
  stage(source, {})
  stage(peer, {})
  const saving = wait(source)
  await expect(wait(peer)).resolves.toEqual({ ok: true })
  first.resolve({ ok: false })
  await expect(saving).resolves.toEqual({ ok: false })
  const child = { sender: b, senderFrame: {} }
  stage(child, {})
  await expect(wait(child)).resolves.toEqual({ ok: false })
  await expect(wait(peer)).resolves.toEqual({ ok: true })
  b.mainFrame = {}
  await expect(wait({ sender: b, senderFrame: b.mainFrame })).resolves.toEqual({ ok: false })
})

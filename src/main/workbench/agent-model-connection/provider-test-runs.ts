import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'

export function createProviderTestRuns() {
  const runs = new WeakMap<WebContents, { id: string; signal: AbortSignal; stop(): void }>()

  return {
    start(sender: WebContents): string {
      runs.get(sender)?.stop()
      const id = randomUUID()
      const controller = new AbortController()
      function navigate(
        event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>
      ): void {
        if (event.isMainFrame && !event.isSameDocument) {
          stop()
        }
      }
      function stop(): void {
        runs.delete(sender)
        controller.abort()
        sender.off('did-start-navigation', navigate)
        sender.off('render-process-gone', stop)
        sender.off('destroyed', stop)
      }
      const run = { id, signal: controller.signal, stop }
      runs.set(sender, run)
      sender.on('did-start-navigation', navigate)
      sender.once('render-process-gone', stop)
      sender.once('destroyed', stop)
      return id
    },
    signalFor(sender: WebContents, id: string): AbortSignal | undefined {
      const run = runs.get(sender)
      return run?.id === id ? run.signal : undefined
    },
    stop(sender: WebContents, id: string): void {
      const run = runs.get(sender)
      if (run?.id === id) {
        run.stop()
      }
    }
  }
}

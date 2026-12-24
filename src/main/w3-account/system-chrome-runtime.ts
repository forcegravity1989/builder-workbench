import { spawnProcess } from '@orca/process-host'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  W3CdpSocket,
  W3ChromeProcess,
  W3ChromeSourceDeps
} from './w3-system-chrome-session-source'

const liveChromeProcesses = new Set<{ kill(): void }>()

export function createSystemChromeSourceDeps(signal?: AbortSignal): W3ChromeSourceDeps {
  return {
    spawnChrome: (chromePath, args) => {
      const child = spawnProcess({ program: chromePath, args, stdio: 'ignore' })
      let spawnError = false
      let active = true
      child.on('error', () => {
        spawnError = true
      })
      const handle: W3ChromeProcess = {
        kill: () => {
          if (!active) {
            return
          }
          active = false
          liveChromeProcesses.delete(handle)
          try {
            child.kill()
          } catch {
            // Already gone.
          }
        },
        hasSpawnError: () => spawnError
      }
      liveChromeProcesses.add(handle)
      return handle
    },
    fileExists: (path) => existsSync(path),
    mkdtemp: (prefix) => mkdtemp(join(tmpdir(), prefix)),
    readFileText: (path) => readFile(path, 'utf-8'),
    removeDir: (path) => rm(path, { recursive: true, force: true }),
    fetchJson: async (url) => {
      const timeout = AbortSignal.timeout(5000)
      const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
      const response = await fetch(url, { signal: requestSignal })
      return response.json()
    },
    connectWebSocket: (url, connectSignal) => {
      const ws = new WebSocket(url)
      const wrapper: W3CdpSocket = {
        send: (data) => ws.send(data),
        close: () => ws.close(),
        onmessage: null,
        onclose: null,
        onerror: null
      }
      ws.onmessage = (event) => wrapper.onmessage?.(event)
      ws.onclose = () => wrapper.onclose?.()
      ws.onerror = () => wrapper.onerror?.()
      return new Promise<W3CdpSocket>((resolve, reject) => {
        ws.onopen = () => resolve(wrapper)
        ws.onerror = () => reject(new Error('cdp-connect-failed'))
        connectSignal?.addEventListener(
          'abort',
          () => {
            try {
              ws.close()
            } catch {
              // Already closed.
            }
            reject(new DOMException('aborted', 'AbortError'))
          },
          { once: true }
        )
      })
    },
    sleep: (ms, sleepSignal) =>
      new Promise<void>((resolve, reject) => {
        const onAbort = (): void => {
          clearTimeout(timer)
          reject(new DOMException('aborted', 'AbortError'))
        }
        const timer = setTimeout(() => {
          sleepSignal?.removeEventListener('abort', onAbort)
          resolve()
        }, ms)
        sleepSignal?.addEventListener('abort', onAbort, { once: true })
      }),
    now: () => Date.now(),
    signal
  }
}

export function stopSystemChromeProcesses(): void {
  for (const process_ of liveChromeProcesses) {
    process_.kill()
  }
  liveChromeProcesses.clear()
}

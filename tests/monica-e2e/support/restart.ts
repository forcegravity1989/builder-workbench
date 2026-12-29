import { once } from 'node:events'
import { unlinkSync } from 'node:fs'
import path from 'node:path'
import type { LaunchOptions } from '../../e2e/desktop/electron-fixtures/orca-restart-launch-options'
import type { ElectronApplication, Page, TestInfo } from '@playwright/test'
import { removeUserDataDirAfterShutdown } from '../../e2e/app-fixtures/windows-ime-profile-cleanup'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { createRestartSession } from '../../e2e/desktop/electron-fixtures/orca-restart'

import { workbenchFrameFlags } from '../../e2e/app-fixtures/workbench-launch-args'
import { observePage } from './evidence'

export type RestartShell = {
  readonly app: ElectronApplication
  page: Page
  restart: (afterExit?: () => unknown) => Promise<Page>
}
export async function withRestart(
  info: TestInfo,
  provideFixture: (shell: RestartShell) => Promise<void>,
  initialProfile: 'completed' | 'empty' | ((userDataDir: string) => void) = 'completed',
  beforeFirstWindow?: LaunchOptions['beforeFirstWindow']
) {
  // Two complete launches plus shutdown, matching Orca's restart journeys.
  info.setTimeout(180_000)
  const session = createRestartSession(info, {
    WORKBENCH_SHELL: '1',
    VITE_WORKBENCH_SHELL: '1',
    ORCA_PRODUCT_NAME: 'Workbench',
    ORCA_BACKGROUND_LAUNCH: '1'
  })
  let current: Awaited<ReturnType<typeof session.launch>> | undefined
  async function launch() {
    current = await session.launch({ extraArgs: workbenchFrameFlags, beforeFirstWindow })
    observePage(info, current.page)
    expect(await current.app.evaluate(({ app }) => app.getPath('userData'))).toBe(
      session.userDataDir
    )
    await current.page.waitForFunction(() => window.__store?.getState().workspaceSessionReady)
    return current
  }
  try {
    if (typeof initialProfile === 'function') {
      initialProfile(session.userDataDir)
    } else if (initialProfile === 'empty') {
      // Orca seeds a completed profile at session creation. The second launch must reuse the user's dismissal.
      unlinkSync(path.join(session.userDataDir, 'orca-data.json'))
    }
    const first = await launch()
    await provideFixture({
      get app() {
        return current?.app ?? first.app
      },
      get page() {
        return current?.page ?? first.page
      },
      async restart(afterExit) {
        const proc = first.app.process()
        expect(proc.pid).toBeGreaterThan(0)
        expect([proc.exitCode, proc.signalCode]).toEqual([null, null])
        const exited = once(proc, 'exit')
        await session.close(first.app)
        current = undefined
        await exited
        expect([proc.exitCode, proc.signalCode, proc.killed]).toEqual([0, null, false])
        const saved = afterExit?.()
        const next = await launch()
        expect(next.app.process().pid).toBeGreaterThan(0)
        expect(next.app.process().pid).not.toBe(proc.pid)
        await info.attach('正常退出并复用隔离配置', {
          body: JSON.stringify({
            before: proc.pid,
            exit: proc.exitCode,
            after: next.app.process().pid,
            saved
          }),
          contentType: 'application/json'
        })
        return next.page
      }
    })
  } finally {
    await dispose()
  }

  async function dispose() {
    const last = current?.app.process()
    try {
      await session.dispose(current?.app)
    } catch (error) {
      // Only retry a Windows profile removal failure, never a failed app shutdown.
      if (
        !last ||
        last.exitCode !== 0 ||
        last.signalCode !== null ||
        last.killed ||
        process.platform !== 'win32' ||
        !(error instanceof Error) ||
        !('code' in error) ||
        (error.code !== 'EPERM' && error.code !== 'EBUSY') ||
        !('path' in error) ||
        typeof error.path !== 'string' ||
        path.toNamespacedPath(error.path) !== path.toNamespacedPath(session.userDataDir)
      ) {
        throw error
      }
      await removeUserDataDirAfterShutdown(session.userDataDir, 'restart')
    }
  }
}

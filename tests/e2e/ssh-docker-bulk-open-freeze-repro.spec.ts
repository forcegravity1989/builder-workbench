/**
 * Freeze repro R2 — direct SSH topology via Docker SSH relay.
 *
 * Requires: ORCA_E2E_SSH_DOCKER=1 and Docker available.
 *
 * Run:
 *   ORCA_E2E_SSH_DOCKER=1 pnpm run test:e2e:ssh-docker-bulk-open-freeze
 */
import path from 'node:path'
import { expect, test } from './desktop/electron-fixtures/orca-app'
import {
  cleanupDockerSshRelayTarget,
  DOCKER_SSH_RELAY_REMOTE_REPO_PATH,
  execDockerSshRelayTargetCommand,
  startDockerSshRelayTarget,
  type DockerSshRelayTarget
} from './app-fixtures/docker-ssh-relay-target'
import { connectDockerSshRelayTarget } from './app-fixtures/docker-ssh-relay-connection'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from './desktop/renderer-probes/store'
import {
  execInTerminal,
  focusLastTerminalPane,
  splitActiveTerminalPane,
  waitForActiveTerminalManager,
  waitForTerminalOutput
} from './terminal/layout/terminal-pane-operations'
import { waitForActivePanePtyId } from './terminal/input/terminal'
import { startRendererLagProbe } from './paired-runtime-retention-metrics'
import {
  HARD_FREEZE_LAG_MS,
  SOFT_FREEZE_LAG_MS
} from './app-fixtures/remote-session-bulk-open-oracle'

const RUN_DOCKER_SSH = process.env.ORCA_E2E_SSH_DOCKER === '1'
const REPORT_DIR = path.join(process.cwd(), 'test-results', 'freeze-repro')
const SESSION_SPLITS = 5
const FLOOD_READ_CHARS = 80_000

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

function continuousFloodCommand(runId: string, index: number): string {
  // Node one-liner: continuous 2KB frames @ ~8ms like agent output.
  const script = [
    `const id='SSH_BULK_${runId}_${index}'`,
    "process.stdout.write('READY:'+id+'\\n')",
    'let f=0',
    "const c='S'.repeat(2048)",
    "setInterval(()=>{f++;process.stdout.write('BG:'+id+':'+f+':'+c+'\\n')},8)",
    'process.stdin.resume()'
  ].join(';')
  return `node -e ${shellQuote(script)}`
}

test.describe('R2 Docker SSH bulk-open freeze', () => {
  test.skip(!RUN_DOCKER_SSH, 'Set ORCA_E2E_SSH_DOCKER=1 to run Docker SSH freeze repro')

  // Headless Linux disables compositing and schedules idle RAFs ~1s apart; use headed CI.
  // Headed SwiftShader restores ~16ms frames without changing the freeze budgets.
  test('bulk-open many flooding SSH terminals and measure renderer lag @freeze-repro @headful', async ({
    orcaPage,
    registerPostElectronShutdownCleanup
  }, testInfo) => {
    // Docker SSH startup and five flooding PTYs run before the latency measurements.
    test.setTimeout(420_000)
    let target: DockerSshRelayTarget | null = null
    try {
      target = startDockerSshRelayTarget(testInfo)
      registerPostElectronShutdownCleanup(async () => {
        if (target) {
          cleanupDockerSshRelayTarget(target)
        }
      })

      // Why: session restore must settle before the remote worktree is added, or the
      // seeded terminal tab races tab hydration and never binds to the remote PTY.
      await waitForSessionReady(orcaPage)
      await waitForActiveWorktree(orcaPage)
      await connectDockerSshRelayTarget(orcaPage, target, {
        remotePath: DOCKER_SSH_RELAY_REMOTE_REPO_PATH
      })

      const runId = `${Date.now()}`
      // First terminal on the SSH worktree.
      await ensureTerminalVisible(orcaPage, 45_000)
      await waitForActiveTerminalManager(orcaPage, 60_000)
      const firstPtyId = await waitForActivePanePtyId(orcaPage, 60_000)
      await execInTerminal(orcaPage, firstPtyId, continuousFloodCommand(runId, 0))
      // Why: the one-shot READY line is buried by the 2KB/8ms flood within ~16ms, so it is
      // unobservable through the terminal read window. The repeating BG marker is the only
      // stable readiness signal, and it also proves the pane is actually flooding.
      await waitForTerminalOutput(orcaPage, `BG:SSH_BULK_${runId}_0:`, 60_000, FLOOD_READ_CHARS)

      for (let i = 1; i < SESSION_SPLITS; i += 1) {
        await splitActiveTerminalPane(orcaPage, 'vertical')
        await focusLastTerminalPane(orcaPage)
        const panePtyId = await waitForActivePanePtyId(orcaPage, 30_000)
        await execInTerminal(orcaPage, panePtyId, continuousFloodCommand(runId, i))
        await waitForTerminalOutput(
          orcaPage,
          `BG:SSH_BULK_${runId}_${i}:`,
          60_000,
          FLOOD_READ_CHARS
        )
      }

      // Leave the workspace view so panes go inactive while flooding.
      await orcaPage.evaluate(() => window.__store?.getState().setActiveView('tasks'))
      // ast-grep-ignore: test-no-real-time-wait -- Accumulate a fixed amount of background output before reopening the flooding panes.
      await orcaPage.waitForTimeout(4_000)

      const hiddenProbe = await startRendererLagProbe(orcaPage)
      // ast-grep-ignore: test-no-real-time-wait -- Measure hidden renderer lag while the terminals continue flooding.
      await orcaPage.waitForTimeout(2_000)
      const hiddenFloodMaxLagMs = await hiddenProbe.evaluate((probe) => probe.stop())
      await hiddenProbe.dispose()

      // Burst open: return to terminal and cycle panes rapidly.
      const openProbe = await startRendererLagProbe(orcaPage)
      await orcaPage.evaluate(() => window.__store?.getState().setActiveView('terminal'))
      // ast-grep-ignore: test-no-polling-loop -- Three rounds of real input generate the burst; this loop does not poll for readiness.
      for (let pass = 0; pass < 3; pass += 1) {
        // ast-grep-ignore: test-no-polling-loop -- Exercise each pane with paced input; there is no readiness condition to poll.
        for (let i = 0; i < SESSION_SPLITS; i += 1) {
          await orcaPage.keyboard.press(process.platform === 'darwin' ? 'Meta+]' : 'Control+]')
          // ast-grep-ignore: test-no-real-time-wait -- Space successive real keystrokes by 50 ms to reproduce the activation burst.
          await orcaPage.waitForTimeout(50)
        }
      }
      // ast-grep-ignore: test-no-real-time-wait -- Include residual renderer lag after the input burst in the sample.
      await orcaPage.waitForTimeout(3_000)
      const bulkOpenMaxLagMs = await openProbe.evaluate((probe) => probe.stop())
      await openProbe.dispose()

      const interactionProbeMs = await orcaPage.evaluate(async () => {
        const started = performance.now()
        const state = window.__store?.getState()
        const view = state?.activeView
        state?.setActiveView(view === 'tasks' ? 'terminal' : 'tasks')
        await new Promise<void>((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r()))
        )
        state?.setActiveView(view ?? 'terminal')
        await new Promise<void>((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r()))
        )
        return performance.now() - started
      })

      const report = {
        topology: 'docker-ssh' as const,
        sessionCount: SESSION_SPLITS,
        hiddenFloodMaxLagMs,
        bulkOpenMaxLagMs,
        interactionProbeMs,
        softFreeze:
          bulkOpenMaxLagMs >= SOFT_FREEZE_LAG_MS || interactionProbeMs >= SOFT_FREEZE_LAG_MS,
        hardFreeze:
          bulkOpenMaxLagMs >= HARD_FREEZE_LAG_MS || interactionProbeMs >= HARD_FREEZE_LAG_MS,
        container: target.containerName,
        remoteHostStillStreaming: true
      }

      const { mkdirSync, writeFileSync } = await import('node:fs')
      mkdirSync(REPORT_DIR, { recursive: true })
      writeFileSync(
        path.join(REPORT_DIR, 'bulk-open-freeze-docker-ssh.json'),
        `${JSON.stringify(report, null, 2)}\n`
      )
      console.log('[freeze-repro R2]', JSON.stringify(report, null, 2))

      // Host still producing frames (host alive, client stuck).
      const hostFrames = execDockerSshRelayTargetCommand(
        target,
        `ps aux | grep -c '[n]ode -e' || true`
      )
      expect(Number(hostFrames) || 0).toBeGreaterThan(0)

      if (report.hardFreeze) {
        throw new Error(
          `HARD FREEZE on Docker SSH: lag=${bulkOpenMaxLagMs.toFixed(0)}ms interaction=${interactionProbeMs.toFixed(0)}ms`
        )
      }
      if (report.softFreeze) {
        throw new Error(
          `SOFT FREEZE on Docker SSH: lag=${bulkOpenMaxLagMs.toFixed(0)}ms interaction=${interactionProbeMs.toFixed(0)}ms`
        )
      }
    } finally {
      if (target) {
        cleanupDockerSshRelayTarget(target)
      }
    }
  })
})

import { runProcess } from '@orca/process-host'
import { resolveCommand } from '../git/command-runner/host-routing/wsl-command-resolution'
import { findRunnableLocalCommand } from '../ipc/preflight/preflight-command-exec'
import { buildLocalPreflightEnv } from '../ipc/preflight/preflight-local-env'
import { waitForPromiseWithSignal } from '../../shared/concurrency/abort-signal-reason'
import { resolveWelinkRoute } from '../workbench/reporting/report-submission'
import { runPacedWelinkTask } from '../workbench/reporting/welink-cli-pacing'
import {
  downloadOneboxFile,
  listFolder,
  WelinkReportError,
  type WelinkRoute
} from '../workbench/reporting/welink-onebox-client'
import { groupSpaceVersionFolderName, type GroupSpaceFile } from './group-space-installer-match'
import { stageMatchedInstaller } from './group-space-update-mirror'
import type { UpdateArtifact } from './resumable-update-download'

/** OneBox space id for the Monica user group. The chat group id is not this value. */
export const MONICA_UPDATE_MIRROR_SPACE_ID = '24558240'

const LIST_TIMEOUT_MS = 6_000
const ROUTE_TIMEOUT_MS = 8_000
const LOOKUP_BUDGET_MS = 15_000

async function runMirrorCli(
  route: WelinkRoute,
  binary: string,
  args: string[],
  signal: AbortSignal,
  timeoutMs: number | null
): Promise<{ stdout: string; stderr: string }> {
  signal.throwIfAborted()
  const env = buildLocalPreflightEnv()
  const command = resolveCommand(binary, args, undefined, route.wslDistro, {
    env,
    useWslLoginShell: true,
    captureLoginShellOutput: timeoutMs !== null,
    terminationBarrier: true
  })
  const result = await runProcess({
    program: command.binary,
    args: command.args,
    cwd: command.cwd,
    env,
    signal,
    timeoutMs,
    terminationBarrier: command.termination ?? true
  })
  signal.throwIfAborted()
  if (result.code !== 0 || result.timedOut || (timeoutMs !== null && result.outputTruncated)) {
    throw new Error('OneBox command failed.')
  }
  return {
    stdout: command.captured?.readStdout(result.stdout) ?? result.stdout,
    stderr: result.stderr
  }
}

function failureText(error: unknown): string {
  if (error instanceof WelinkReportError) {
    return error.category
  }
  return error instanceof Error ? error.message : String(error)
}

/**
 * Put the group-space installer on the GitHub cache path when it is the same file.
 * Any miss or failure leaves the cache untouched so the GitHub download still runs.
 */
export async function stageGroupSpaceInstaller(
  artifact: UpdateArtifact,
  destination: string,
  requestSignal: AbortSignal
): Promise<void> {
  const version = artifact.version
  if (!version || requestSignal.aborted) {
    return
  }
  const deadlineAt = Date.now() + LOOKUP_BUDGET_MS
  const lookupSignal = AbortSignal.any([requestSignal, AbortSignal.timeout(LOOKUP_BUDGET_MS)])
  try {
    const route = await waitForPromiseWithSignal(
      resolveWelinkRoute(),
      AbortSignal.any([lookupSignal, AbortSignal.timeout(ROUTE_TIMEOUT_MS)])
    )
    let binary = 'welink-cli'
    if (!route.wslDistro) {
      const probe = await waitForPromiseWithSignal(findRunnableLocalCommand(binary), lookupSignal)
      if (probe.status !== 'available') {
        return
      }
      binary = probe.binary
    }
    const list = (parent: string, stopWhen?: Parameters<typeof listFolder>[3]) =>
      waitForPromiseWithSignal(
        listFolder(route, MONICA_UPDATE_MIRROR_SPACE_ID, parent, stopWhen, (cliRoute, args) =>
          runPacedWelinkTask(
            () => runMirrorCli(cliRoute, binary, args, lookupSignal, LIST_TIMEOUT_MS),
            {
              at: deadlineAt,
              error: new Error('Group space lookup timed out.')
            }
          )
        ),
        lookupSignal
      )
    const staging = stageMatchedInstaller(artifact, destination, requestSignal, {
      listFolders: async (parent, stop) =>
        (await list(parent, ({ folders }) => stop(folders))).folders,
      listFiles: async (parent) =>
        (await list(parent)).files.filter(
          (file): file is GroupSpaceFile => file.size !== undefined
        ),
      download: async (file, directory) => {
        await downloadOneboxFile(
          route,
          MONICA_UPDATE_MIRROR_SPACE_ID,
          file.id,
          directory,
          (host, args) =>
            runPacedWelinkTask(() => runMirrorCli(host, binary, args, requestSignal, null), {
              at: Date.now() + LIST_TIMEOUT_MS,
              error: new Error('Group space download queue timed out.')
            })
        )
      }
    })
    const staged = await waitForPromiseWithSignal(staging, requestSignal)
    if (requestSignal.aborted || (!staged.ok && staged.reason === 'aborted')) {
      return
    }
    if (staged.ok) {
      console.info(`[updater] Using the group space installer for ${version}.`)
      return
    }
    if (staged.reason === 'mismatch') {
      console.warn(
        `[updater] Group space installer for ${version} did not match the GitHub manifest; downloading from GitHub.`
      )
      return
    }
    console.info(
      `[updater] Group space has no ${groupSpaceVersionFolderName(version)} installer that matches the GitHub manifest; downloading from GitHub.`
    )
  } catch (error) {
    if (requestSignal.aborted) {
      return
    }
    console.warn(
      `[updater] Group space installer unavailable; downloading from GitHub. ${failureText(error)}`
    )
  }
}

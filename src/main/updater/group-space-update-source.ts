import { waitForPromiseWithSignal } from '../../shared/concurrency/abort-signal-reason'
import { toLinuxPath } from '../../shared/file-access/wsl-paths'
import { resolveWelinkRoute } from '../workbench/reporting/report-submission'
import { runPacedWelinkTask } from '../workbench/reporting/welink-cli-pacing'
import {
  listFolder,
  runWelinkCli,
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
const MIRROR_BUDGET_MS = 45_000

function pacedCli(
  route: WelinkRoute,
  args: string[],
  timeoutMs: number,
  deadlineAt: number,
  signal: AbortSignal
): Promise<{ stdout: string; stderr: string }> {
  const timeoutError = new Error('Group space lookup timed out.')
  return runPacedWelinkTask(
    () => {
      signal.throwIfAborted()
      return runWelinkCli(route, args, Math.min(timeoutMs, Math.max(1, deadlineAt - Date.now())))
    },
    { at: deadlineAt, error: timeoutError }
  )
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
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(MIRROR_BUDGET_MS)])
  const version = artifact.version
  if (!version || signal.aborted) {
    return
  }
  const deadlineAt = Date.now() + MIRROR_BUDGET_MS
  try {
    const route = await waitForPromiseWithSignal(
      resolveWelinkRoute(),
      AbortSignal.any([signal, AbortSignal.timeout(ROUTE_TIMEOUT_MS)])
    )
    const list = (parent: string, stopWhen?: Parameters<typeof listFolder>[3]) =>
      listFolder(route, MONICA_UPDATE_MIRROR_SPACE_ID, parent, stopWhen, (cliRoute, args) =>
        pacedCli(cliRoute, args, LIST_TIMEOUT_MS, deadlineAt, signal)
      )
    const staging = stageMatchedInstaller(artifact, destination, signal, {
      listFolders: async (parent, stop) =>
        (await list(parent, ({ folders }) => stop(folders))).folders,
      listFiles: async (parent) =>
        (await list(parent)).files.filter(
          (file): file is GroupSpaceFile => file.size !== undefined
        ),
      download: async (file, directory) => {
        if (deadlineAt - Date.now() < 5_000) {
          throw new Error('Group space lookup timed out.')
        }
        const output = route.wslDistro ? toLinuxPath(directory) : directory
        await pacedCli(
          route,
          [
            'onebox',
            'file-download',
            '--space-id',
            MONICA_UPDATE_MIRROR_SPACE_ID,
            '--file-id',
            file.id,
            '--output',
            output
          ],
          MIRROR_BUDGET_MS,
          deadlineAt,
          signal
        )
      }
    })
    const staged = await waitForPromiseWithSignal(staging, signal)
    if (signal.aborted || (!staged.ok && staged.reason === 'aborted')) {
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

import { existsSync, lstatSync, readdirSync, rmSync, rmdirSync, unlinkSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'

export async function removeUserDataDirAfterShutdown(
  userDataDir: string,
  kind: 'workbench' | 'restart' | 'paired' = 'workbench'
): Promise<void> {
  const pattern =
    kind === 'paired'
      ? /^orca-e2e-headless-paired-[a-zA-Z0-9]{6}$/
      : kind === 'restart'
        ? /^orca-e2e-restart-[a-zA-Z0-9]{6}$/
        : /^workbench-e2e-userdata-[\w-]+$/
  const root = path.resolve(userDataDir)
  if (
    path.dirname(root).toLowerCase() !== path.resolve(os.tmpdir()).toLowerCase() ||
    !pattern.test(path.basename(root)) ||
    (existsSync(root) && (!lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink()))
  ) {
    throw new Error('Refusing to remove a directory outside the isolated E2E profile boundary')
  }
  if (process.platform !== 'win32') {
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 })
    return
  }
  // Retrying recursive rm at each parent of an IME lock can exceed teardown's
  // deadline. Use one traversal at a time and bound retries for the whole tree.
  await expect(() => removeProfileKeepingLockedHelperFiles(root)).toPass({
    intervals: [250, 500, 750, 1000],
    // Chromium can hold its DIPS and cache files briefly after shutdown under load.
    // Retry cleanup only. Persistent locks must still fail the case.
    timeout: 10_000
  })
}

/** Windows input helpers can keep their own log or telemetry file open after Electron exits. */
function removeProfileKeepingLockedHelperFiles(root: string): void {
  if (!existsSync(root)) {
    return
  }
  function remove(directory: string): boolean {
    let retained = false
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      // Windows may add an INetCache directory junction. Remove only the link.
      if (entry.isSymbolicLink()) {
        unlinkSync(file)
        continue
      }
      if (entry.isDirectory()) {
        retained = remove(file) || retained
        continue
      }
      try {
        rmSync(file, { force: true })
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        const relative = path.relative(root, file).split(path.sep).join('/')
        if (
          entry.isFile() &&
          (code === 'EPERM' || code === 'EBUSY') &&
          (/^home\/AppData\/LocalLow\/SogouPY\/(?:LOG\/APP\/(?:SGTool(?:_FlashDLL)?|PinyinUp)_\d+\.log|LOG\/IME\/(?:SOGOUSmartAssistant|electron)_\d+\.log|logs\/SGTool\/\d+\/log\.txt)$/i.test(
            relative
          ) ||
            /^home\/AppData\/Roaming\/Tencent\/beacon\/bc_0WIN[A-Z0-9]+_\d{2}\.db(?:-shm|-wal)?$/i.test(
              relative
            ))
        ) {
          retained = true
        } else {
          throw error
        }
      }
    }
    if (!retained) {
      rmdirSync(directory)
    }
    return retained
  }
  const retained = remove(root)
  if (retained) {
    console.warn(`[e2e] Kept locked external helper files only: ${root}`)
  }
}

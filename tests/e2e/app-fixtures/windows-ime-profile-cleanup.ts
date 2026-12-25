import { existsSync, lstatSync, readdirSync, rmSync, rmdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export async function removeUserDataDirAfterShutdown(userDataDir: string): Promise<void> {
  const root = path.resolve(userDataDir)
  if (
    path.dirname(root).toLowerCase() !== path.resolve(os.tmpdir()).toLowerCase() ||
    !/^workbench-e2e-userdata-[\w-]+$/.test(path.basename(root)) ||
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
  for (let attempt = 0; ; attempt++) {
    try {
      removeProfileKeepingLockedHelperFiles(root)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (attempt >= 4 || !code || !['EPERM', 'EBUSY', 'ENOENT', 'ENOTEMPTY'].includes(code)) {
        throw error
      }
      await delay(250 * (attempt + 1))
    }
  }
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
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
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
          (/^home\/AppData\/LocalLow\/SogouPY\/(?:LOG\/APP\/SGTool_\d+\.log|logs\/SGTool\/\d+\/log\.txt)$/i.test(
            relative
          ) ||
            /^home\/AppData\/Roaming\/Tencent\/beacon\/bc_0WIN[A-Z0-9]+_\d{2}\.db$/i.test(relative))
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

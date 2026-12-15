import type { BrowserWindow } from 'electron'
import type { RepoCloneProgress } from '../../../shared/git/clone/clone-target-check'

export function emitCloneProgress(mainWindow: BrowserWindow, progress: RepoCloneProgress): void {
  if (mainWindow.isDestroyed()) {
    return
  }
  try {
    mainWindow.webContents.send('repos:clone-progress', progress)
  } catch {
    // A renderer reload must not interrupt clone registration.
  }
}

export function emitCloneProgressFromText(
  mainWindow: BrowserWindow,
  text: string,
  progressId: string
): void {
  for (const line of text.split(/[\r\n]+/)) {
    const match = line.match(/^([\w\s]+):\s+(\d+)%/)
    if (match) {
      emitCloneProgress(mainWindow, {
        progressId,
        phase: match[1].trim(),
        percent: Number.parseInt(match[2], 10)
      })
    }
  }
}

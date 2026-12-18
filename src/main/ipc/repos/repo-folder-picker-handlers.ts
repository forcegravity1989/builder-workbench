import type { BrowserWindow, OpenDialogOptions } from 'electron'
import { ipcMain } from 'electron'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { getDefaultCreateProjectParent } from '../../runtime/repositories/default-create-project-parent'
import {
  chooseProjectPickerStart,
  packagedWindowsInstallDir
} from '../../runtime/repositories/install-dir-project-location'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { Store } from '../../persistence/loading-store/store'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../shared/execution-host/execution-host'
import { withoutWslMovedRepos } from '../../persistence/moving-wsl-projects/quiescence/wsl-move-scope-guard'
import { resolveSenderWindow } from '../../window/app-window-routing'
import { showSingleFlightOpenDialog } from '../dialogs/single-flight-open-dialog'

// Why: the OS's last-used folder is shared with attachment and save dialogs, so start beside the newest local project.
function newestLocalProjectParent(store: Pick<Store, 'getRepos'>): string | undefined {
  let newest: Repo | undefined
  for (const repo of withoutWslMovedRepos(store.getRepos())) {
    if (
      getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID &&
      (!newest || repo.addedAt > newest.addedAt)
    ) {
      newest = repo
    }
  }
  return newest ? dirname(newest.path) : undefined
}

function ensurePickerDirectory(dir: string): string | undefined {
  try {
    mkdirSync(dir, { recursive: true })
    return dir
  } catch {
    return undefined
  }
}

type ProjectPickerStore = Pick<Store, 'getRepos'> & {
  getSettings: () => Pick<GlobalSettings, 'hostSettingOverrides'> & { workspaceDir?: string }
}

function projectPickerDefaultPath(store: ProjectPickerStore): string | undefined {
  const installDir = packagedWindowsInstallDir()
  const newest = newestLocalProjectParent(store)
  const suggested = getDefaultCreateProjectParent(store.getSettings())
  const start = chooseProjectPickerStart(newest, suggested, installDir)
  if (newest && start === newest) {
    return newest
  }
  return ensurePickerDirectory(start)
}

export function registerRepoFolderPickerHandlers(
  mainWindow: BrowserWindow,
  store: ProjectPickerStore,
  ipc: Pick<typeof ipcMain, 'handle'> = ipcMain
): void {
  const projectPickerOptions = (
    properties: OpenDialogOptions['properties']
  ): OpenDialogOptions => ({ defaultPath: projectPickerDefaultPath(store), properties })

  ipc.handle('repos:pickFolder', async (event) => {
    const parentWindow = resolveSenderWindow(event.sender) ?? mainWindow
    const result = await showSingleFlightOpenDialog(
      projectPickerOptions(['openDirectory']),
      parentWindow
    )
    if (result.canceled || result.filePaths.length === 0) {
      return null
    }
    return result.filePaths[0]
  })

  ipc.handle('repos:pickFolders', async (event) => {
    const parentWindow = resolveSenderWindow(event.sender) ?? mainWindow
    const result = await showSingleFlightOpenDialog(
      projectPickerOptions(['openDirectory', 'multiSelections']),
      parentWindow
    )
    if (result.canceled || result.filePaths.length === 0) {
      return []
    }
    return result.filePaths
  })

  // Clone destinations need a generic picker because they may not contain a Git repo.
  ipc.handle('repos:pickDirectory', async (event) => {
    const parentWindow = resolveSenderWindow(event.sender) ?? mainWindow
    const result = await showSingleFlightOpenDialog(
      // macOS creates typed partial paths when directory creation is enabled; defer creation to submit.
      projectPickerOptions(['openDirectory']),
      parentWindow
    )
    if (result.canceled || result.filePaths.length === 0) {
      return null
    }
    return result.filePaths[0]
  })
}

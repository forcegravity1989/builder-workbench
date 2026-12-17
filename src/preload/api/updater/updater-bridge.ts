import { ipcRenderer } from 'electron'
import type {
  QuitAndInstallAdmission,
  UpdateStatus
} from '../../../shared/updater/update-status-types'
import type { UpdaterQuitAndInstallOptions } from './updater-api'
import { prepareAndInvokeUpdaterInstall } from '../../renderer/restart/renderer-restart-wiring'
import {
  awaitBeforeUnloadCheckpoint,
  holdManualUpdateInput,
  isNativeUpdatePreparationHeld,
  releaseManualUpdateInput,
  updaterQuitAbortRelay
} from '../../renderer/renderer-runtime'
import type { PreloadApi } from '../../api-types'

export const updaterApi = {
  getStatus: () => ipcRenderer.invoke('updater:getStatus'),
  getVersion: () => ipcRenderer.invoke('updater:getVersion'),
  getVersionInfo: () => ipcRenderer.invoke('updater:getVersionInfo'),
  check: (options) => ipcRenderer.invoke('updater:check', options),
  download: () => ipcRenderer.invoke('updater:download'),
  dismissNudge: () => ipcRenderer.invoke('updater:dismissNudge'),
  dismissAvailableUpdate: () => ipcRenderer.invoke('updater:dismissAvailableUpdate'),
  snoozeRequiredUpdate: () => ipcRenderer.invoke('updater:snoozeRequiredUpdate'),
  getLinuxPackageInstallInstructions: () =>
    ipcRenderer.invoke('updater:getLinuxPackageInstallInstructions'),
  showLinuxPackage: () => ipcRenderer.invoke('updater:showLinuxPackage'),
  listBuilds: (channel, options) => ipcRenderer.invoke('updater:listBuilds', channel, options),
  quitAndInstall: (options?: UpdaterQuitAndInstallOptions): Promise<QuitAndInstallAdmission> => {
    if (isNativeUpdatePreparationHeld()) {
      return Promise.resolve({ accepted: false, reason: 'busy' })
    }
    holdManualUpdateInput()
    return prepareAndInvokeUpdaterInstall(
      window,
      updaterQuitAbortRelay,
      () => ipcRenderer.invoke('updater:quitAndInstall'),
      awaitBeforeUnloadCheckpoint,
      options
    ).catch((error: unknown) => {
      releaseManualUpdateInput()
      throw error
    })
  },
  getInstallReadiness: (expectedVersion) =>
    ipcRenderer.invoke('updater:getInstallReadiness', expectedVersion),

  onStatus: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, status: UpdateStatus) => callback(status)
    ipcRenderer.on('updater:status', listener)
    return () => ipcRenderer.removeListener('updater:status', listener)
  },
  onClearDismissal: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent) => callback()
    ipcRenderer.on('updater:clearDismissal', listener)
    return () => ipcRenderer.removeListener('updater:clearDismissal', listener)
  }
} satisfies PreloadApi['updater']

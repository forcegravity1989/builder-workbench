import type {
  InstallReadiness,
  LinuxPackageInstallInstructions,
  QuitAndInstallAdmission,
  ReleaseBuildListResult,
  UpdateCheckOptions,
  UpdateStatus
} from '../../../shared/updater/update-status-types'
import type { AppVersionInfo } from '../../../shared/app-lifecycle/identity/app-version-info'
import type { ReleaseChannel } from '../../../shared/updater/release-channel'

export type UpdaterQuitAndInstallOptions = {
  /** Skip the session checkpoint and do not let a later unload cancel the quit. */
  discardUnsavedSession?: boolean
}

export type UpdaterApi = {
  getVersion: () => Promise<string>
  getVersionInfo: () => Promise<AppVersionInfo>
  getStatus: () => Promise<UpdateStatus>
  check: (options?: UpdateCheckOptions) => Promise<void>
  download: () => Promise<void>
  quitAndInstall: (options?: UpdaterQuitAndInstallOptions) => Promise<QuitAndInstallAdmission>
  /** Desktop-only. Read-only preview of a manual restart for `expectedVersion`. */
  getInstallReadiness: (expectedVersion?: string) => Promise<InstallReadiness>
  dismissNudge: () => Promise<void>
  dismissAvailableUpdate: () => Promise<void>
  snoozeRequiredUpdate: () => Promise<void>
  /** Desktop-only. Rejects unless the current status carries `linux-package-install` recovery. */
  getLinuxPackageInstallInstructions: () => Promise<LinuxPackageInstallInstructions>
  /** Desktop-only. Reveals the revalidated cached package in the native file manager. */
  showLinuxPackage: () => Promise<void>
  /** Use force to bypass the cache only for an explicit refresh. */
  listBuilds: (
    channel: ReleaseChannel,
    options?: { force?: boolean }
  ) => Promise<ReleaseBuildListResult>

  onStatus: (callback: (status: UpdateStatus) => void) => () => void
  onClearDismissal: (callback: () => void) => () => void
}

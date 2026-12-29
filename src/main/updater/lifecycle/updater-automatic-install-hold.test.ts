import type * as AppWindowRegistry from '../../window/app-window-registry'
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import type * as PrereleaseFeed from '../releases/updater-prerelease-feed'
import { fetchNewerReleaseTagsWithReadiness } from '../releases/updater-prerelease-feed'
import { AUTO_UPDATE_RETRY_INTERVAL_MS } from './updater-state'
import { UpdaterSetup } from './updater-setup'

const { autoUpdater, nativeUpdater, hasAutomaticInstallBlockingWork } = await vi.hoisted(
  async () => {
    const { EventEmitter } = await import('node:events')
    return {
      autoUpdater: Object.assign(new EventEmitter(), {
        setFeedURL: vi.fn(),
        checkForUpdates: vi.fn<() => Promise<unknown>>(),
        downloadUpdate: vi.fn(async () => []),
        quitAndInstall: vi.fn()
      }),
      nativeUpdater: new EventEmitter(),
      hasAutomaticInstallBlockingWork: vi.fn<() => boolean>()
    }
  }
)

vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), { isPackaged: true, getVersion: () => '1.0.0' }),
  autoUpdater: nativeUpdater,
  powerMonitor: new EventEmitter()
}))
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => autoUpdater }))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({ configureMacShipItScheduling: vi.fn() }))
vi.mock('../linux-package/linux-update-package-type', () => ({
  getLinuxPackageType: () => 'non-root',
  getLinuxRootPackageType: () => null,
  isExternallyManagedLinuxInstall: () => false
}))
vi.mock('../nudges/nudge-campaign', () => ({ fetchNudge: async () => null }))
vi.mock('../releases/updater-prerelease-feed', async (original) => ({
  ...(await original<typeof PrereleaseFeed>()),
  fetchNewerReleaseTagsWithReadiness: vi
    .fn<typeof PrereleaseFeed.fetchNewerReleaseTagsWithReadiness>()
    .mockResolvedValue({ state: 'ready', tags: ['v1.1.0'] })
}))
vi.mock('./automatic-install-blocking-work', () => ({ hasAutomaticInstallBlockingWork }))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))
const { fullAppWindows, prepareRendererForUpdate } = vi.hoisted(() => ({
  fullAppWindows: vi.fn<() => { window: { webContents: WebContents } }[]>(),
  prepareRendererForUpdate: vi.fn<(contents: WebContents) => Promise<(() => void) | null>>()
}))
vi.mock('../../window/app-window-registry', async (original) => ({
  ...(await original<typeof AppWindowRegistry>()),
  fullAppWindows
}))
vi.mock('../../window/renderer-relays/native-unload-coordinator', () => ({
  prepareRendererForUpdate
}))
vi.mock('./serve-supervisor-install-park', () => ({
  commitServeSupervisorPark: async () => {},
  releaseServeSupervisorPark: async () => {}
}))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))
vi.mock('../../cli/appimage/appimage-copy-pre-extraction', () => ({
  preExtractDownloadedAppImageUpdate: async () => false
}))

describe('Workbench release checks and installation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubEnv('WORKBENCH_SHELL', '1')
    // The reported platform; macOS adds a Squirrel staging step this harness does not emulate.
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    autoUpdater.removeAllListeners()
    nativeUpdater.removeAllListeners()
    autoUpdater.quitAndInstall.mockClear()
    fullAppWindows.mockReset().mockReturnValue([])
    prepareRendererForUpdate.mockReset().mockResolvedValue(() => {})
    hasAutomaticInstallBlockingWork.mockReset().mockReturnValue(true)
    autoUpdater.checkForUpdates.mockImplementation(async () => {
      autoUpdater.emit('checking-for-update')
      autoUpdater.emit('update-available', { version: '1.1.0' })
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('waits for the newest stable release instead of offering the previous one, then retries', async () => {
    const updater = new UpdaterSetup()
    updater.setupAutoUpdater(null, {
      getAutomaticUpdateMode: () => 'notify',
      getLastUpdateCheckAt: Date.now
    })
    const lookup = vi.mocked(fetchNewerReleaseTagsWithReadiness)
    lookup.mockClear()
    lookup.mockResolvedValueOnce({ state: 'not-ready', tags: [], lastGoodTag: 'v1.0.9' })
    autoUpdater.setFeedURL.mockClear()
    autoUpdater.checkForUpdates.mockClear()

    updater.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'error',
      messageCode: 'releaseNotReady',
      userInitiated: true
    })
    expect(autoUpdater.setFeedURL).not.toHaveBeenCalled()
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(AUTO_UPDATE_RETRY_INTERVAL_MS)
    expect(lookup).toHaveBeenCalledTimes(2)
    expect(autoUpdater.setFeedURL).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ url: expect.stringMatching(/\/releases\/download\/v1\.1\.0$/) })
    )
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledOnce()
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'available', version: '1.1.0' })
  })

  it('keeps a held update ready, then installs it on a later check once sessions end', async () => {
    const updater = new UpdaterSetup()
    updater.setupAutoUpdater(null, {
      getAutomaticUpdateMode: () => 'auto',
      getLastUpdateCheckAt: Date.now
    })

    await downloadAutomatically(updater)
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    const held = updater.getUpdateStatus()
    expect(held).toMatchObject({
      state: 'downloaded',
      version: '1.1.0',
      automaticInstallHeld: true
    })
    expect(held).not.toHaveProperty('installing')

    const secondary = testContents()
    fullAppWindows.mockReturnValue([{ window: { webContents: secondary } }])
    hasAutomaticInstallBlockingWork.mockReturnValue(false)
    await downloadAutomatically(updater)
    expect(prepareRendererForUpdate).toHaveBeenCalledWith(secondary)
    expect(autoUpdater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true)
  })

  it('aborts a manual install when another window fails to save, then allows a retry', async () => {
    const updater = new UpdaterSetup()
    updater.setupAutoUpdater(null, {
      getAutomaticUpdateMode: () => 'auto',
      getLastUpdateCheckAt: Date.now
    })
    await downloadAutomatically(updater)

    const sender = testContents()
    const savedWindow = testContents()
    const failingWindow = testContents()
    fullAppWindows.mockReturnValue(
      [sender, savedWindow, failingWindow].map((webContents) => ({ window: { webContents } }))
    )
    const cancelSavedWindow = vi.fn()
    const checkpoint = Promise.withResolvers<null>()
    prepareRendererForUpdate
      .mockResolvedValueOnce(cancelSavedWindow)
      .mockReturnValueOnce(checkpoint.promise)

    expect(updater.quitAndInstall('manual', undefined, sender)).toEqual({ accepted: true })
    expect(updater.quitAndInstall('manual', undefined, savedWindow)).toEqual({
      accepted: false,
      reason: 'busy'
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(prepareRendererForUpdate.mock.calls).toEqual([[savedWindow], [failingWindow]])
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()

    checkpoint.resolve(null)
    await vi.advanceTimersByTimeAsync(0)
    expect(cancelSavedWindow).toHaveBeenCalledOnce()
    expect(sender.send).toHaveBeenCalledWith('updater:quitAndInstallAborted')
    expect(sender.send).toHaveBeenCalledWith(
      'updater:status',
      expect.objectContaining({ state: 'error', retryAction: 'install' })
    )
    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'error',
      retryAction: 'install'
    })
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()

    // A window opened while another checkpoint is pending must join a fresh attempt.
    const lateWindow = testContents()
    const retry = Promise.withResolvers<() => void>()
    prepareRendererForUpdate.mockReturnValueOnce(retry.promise)
    expect(updater.quitAndInstall('manual', undefined, sender)).toEqual({ accepted: true })
    await vi.advanceTimersByTimeAsync(1000)
    fullAppWindows.mockReturnValue(
      [sender, savedWindow, failingWindow, lateWindow].map((webContents) => ({
        window: { webContents }
      }))
    )
    const releaseRetry = vi.fn()
    retry.resolve(releaseRetry)
    await vi.advanceTimersByTimeAsync(0)
    expect(releaseRetry).toHaveBeenCalledOnce()
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()

    expect(updater.quitAndInstall('manual', undefined, sender)).toEqual({ accepted: true })
    await vi.advanceTimersByTimeAsync(1000)
    expect(autoUpdater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(false, true)
    expect(prepareRendererForUpdate).toHaveBeenCalledWith(lateWindow)
  })
})

async function downloadAutomatically(updater: UpdaterSetup): Promise<void> {
  updater.checkForUpdates()
  await vi.advanceTimersByTimeAsync(0)
  autoUpdater.emit('update-downloaded', { version: '1.1.0', files: [] })
  await vi.advanceTimersByTimeAsync(1000)
}

function testContents(): WebContents {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only abort delivery is exercised on these stubs.
  return Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    send: vi.fn()
  }) as unknown as WebContents
}

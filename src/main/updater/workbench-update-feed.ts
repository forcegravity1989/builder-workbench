import { app, net } from 'electron'
import { join } from 'node:path'
import { isWorkbenchProduct } from '../startup/workbench-product'
import type { ElectronAutoUpdater } from './electron-updater-loader'
import { WORKBENCH_RELEASE_REPO } from '../../shared/updater/release-channel'
import { startRecoverableUpdateFeed } from './recoverable-update-feed'
import { getGenericUpdateFeedOptions } from './updater-generic-feed-options'

let activeFeed: {
  upstream: string
  promise: ReturnType<typeof startRecoverableUpdateFeed>
} | null = null
let quitCleanupRegistered = false

export async function setRecoverableReleaseFeed(
  updater: ElectronAutoUpdater,
  upstream: string,
  isCurrent: () => boolean
): Promise<boolean> {
  if (!isCurrent()) {
    return false
  }
  if (
    process.platform !== 'win32' ||
    !isWorkbenchProduct() ||
    !upstream.startsWith(`https://github.com/${WORKBENCH_RELEASE_REPO}/releases/`)
  ) {
    updater.setFeedURL(getGenericUpdateFeedOptions(upstream))
    return true
  }
  if (!quitCleanupRegistered) {
    quitCleanupRegistered = true
    app.once('will-quit', () => {
      void activeFeed?.promise.then((feed) => feed.close()).catch(() => {})
    })
  }
  if (activeFeed?.upstream !== upstream) {
    void activeFeed?.promise.then((feed) => feed.close()).catch(() => {})
    const promise = startRecoverableUpdateFeed({
      upstream,
      manifestName: `${getGenericUpdateFeedOptions(upstream).channel ?? 'latest'}.yml`,
      cacheDir: join(app.getPath('userData'), 'update-downloads'),
      fetch: (url, init) => net.fetch(url, init),
      stageMirror: async (artifact, destination, signal) => {
        const { stageGroupSpaceInstaller } = await import('./group-space-update-source')
        await stageGroupSpaceInstaller(artifact, destination, signal)
      }
    })
    activeFeed = { upstream, promise }
    void promise.catch(() => {
      if (activeFeed?.promise === promise) {
        activeFeed = null
      }
    })
  }
  const candidate = activeFeed
  const feed = await candidate.promise
  if (!isCurrent() || activeFeed !== candidate) {
    return false
  }
  updater.disableDifferentialDownload = true
  updater.setFeedURL(getGenericUpdateFeedOptions(feed.url))
  return true
}

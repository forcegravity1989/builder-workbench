import { app, net } from 'electron'
import { NsisUpdater } from 'electron-updater'
import { DownloadedUpdateHelper } from 'electron-updater/out/DownloadedUpdateHelper'
import { rejects } from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { on } from 'node:events'
import { mkdirSync, readdirSync, watch } from 'node:fs'
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { artifactCacheKey } from '../../../src/main/network/resumable-artifact-download'
import { startRecoverableUpdateFeed } from '../../../src/main/updater/recoverable-update-feed'

const root = process.env.WORKBENCH_UPDATE_EVIDENCE_DIR!
const nativeUpdater = `electron-updater@${require('electron-updater/package.json').version}`
const corruptRange = process.env.WORKBENCH_UPDATE_CORRUPT_RANGE === '1'
const damaged = corruptRange || process.env.WORKBENCH_UPDATE_DAMAGED_PREFIX === '1'
mkdirSync(join(root, 'profile'), { recursive: true })
app.setPath('userData', join(root, 'profile'))
const payload = Buffer.from('Workbench real Electron transport verification\n'.repeat(32_768))
const sha512 = createHash('sha512').update(payload).digest('base64')
const filename = 'workbench-windows-setup.exe'
const requests: { path: string; range: string | null }[] = []
let interrupted = false
let retireFeed: (() => void) | undefined
const server = createServer((request, response) => {
  const path = request.url ?? ''
  requests.push({ path, range: request.headers.range ?? null })
  if (path === '/release/latest.yml') {
    response.end(
      stringify({
        version: '999.0.0',
        files: [{ url: filename, sha512, size: payload.length }],
        path: filename,
        sha512
      })
    )
  } else if (path === `/release/${filename}`) {
    const offset = Number(request.headers.range?.match(/^bytes=(\d+)-$/)?.[1] ?? 0)
    if (damaged && !corruptRange) {
      // The server ignores Range. A full response must replace the corrupt prefix.
      response.writeHead(200, { 'Content-Length': payload.length })
      response.end(payload)
      return
    }
    if (offset) {
      response.writeHead(206, {
        'Content-Range': `bytes ${offset}-${payload.length - 1}/${payload.length}`,
        'Content-Length': payload.length - offset
      })
    } else {
      response.writeHead(200, { 'Content-Length': payload.length })
    }
    if (!damaged && !interrupted) {
      interrupted = true
      response.write(payload.subarray(0, 262_144))
      setTimeout(() => retireFeed?.(), 50)
      setTimeout(() => response.destroy(), 100)
    } else {
      response.end(payload.subarray(offset))
    }
  } else {
    response.writeHead(404).end()
  }
})

// The updater can reject before the feed removes the corrupt prefix. Subscribe before
// reading the directory so removal immediately before or after this check is observable.
async function waitForDiscard(dir: string, part: string): Promise<void> {
  const watcher = watch(dir)
  const signal = AbortSignal.timeout(5000)
  try {
    if (!readdirSync(dir).includes(part)) {
      return
    }
    for await (const _event of on(watcher, 'change', { signal })) {
      if (!readdirSync(dir).includes(part)) {
        return
      }
    }
  } catch (error) {
    if (!signal.aborted) {
      throw error
    }
  } finally {
    watcher.close()
  }
  // A dropped directory notification must not hide the final state on disk.
  if (readdirSync(dir).includes(part)) {
    throw new Error('Corrupt prefix was not removed before retry')
  }
}

async function verify(): Promise<void> {
  await app.whenReady()
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'app-update.yml'), 'updaterCacheDirName: native-updater\n')
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Origin server did not start')
  }
  const upstream = `http://127.0.0.1:${address.port}/release`
  const feed = await startRecoverableUpdateFeed({
    upstream,
    cacheDir: join(root, 'downloads'),
    fetch: (url, init) => net.fetch(url, init)
  })
  retireFeed = feed.close
  try {
    class FixtureUpdater extends NsisUpdater {
      constructor() {
        super({ provider: 'generic', url: feed.url })
        this.forceDevUpdateConfig = true
        this.updateConfigPath = join(root, 'app-update.yml')
        this.setFeedURL({ provider: 'generic', url: feed.url })
        this.downloadedUpdateHelper = new DownloadedUpdateHelper(join(root, 'native-cache'))
      }
    }
    const updater = new FixtureUpdater()
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.disableDifferentialDownload = true
    let rejectedProgress: number[] | undefined
    const progress: number[] = []
    updater.on('download-progress', (event) => progress.push(event.transferred))
    updater.on('error', (error) => console.error('[native updater]', error.message))
    const staged: string[] = []
    updater.on('update-downloaded', (event) => staged.push(event.version))
    const check = await updater.checkForUpdates()
    if (!check?.isUpdateAvailable) {
      throw new Error('The native updater did not find the fixture release')
    }
    if (damaged) {
      const key = artifactCacheKey(`${upstream}/${filename}`, sha512, payload.length)
      const dir = join(root, 'downloads')
      await mkdir(dir, { recursive: true })
      const part = `${key}.part`
      await writeFile(join(dir, part), Buffer.alloc(262144))
      if (corruptRange) {
        await rejects(updater.downloadUpdate(), { code: 'ERR_CHECKSUM_MISMATCH' })
        await waitForDiscard(dir, part)
        const first = requests.filter((r) => r.path === `/release/${filename}`)
        if (first.length !== 1 || first[0]?.range !== 'bytes=262144-' || staged.length) {
          throw new Error('Expected one rejected range download and no staged update')
        }
        rejectedProgress = progress.splice(0)
      }
    }
    const files = await updater.downloadUpdate()
    if (!(await readFile(files[0]!)).equals(payload)) {
      throw new Error('Native staged bytes did not match')
    }
    const downloads = requests.filter((r) => r.path === `/release/${filename}`)
    if (!downloads.some((request) => request.range === 'bytes=262144-')) {
      throw new Error('No resumed HTTP Range was observed')
    }
    if (corruptRange && (downloads.length !== 2 || downloads[1]?.range !== null)) {
      throw new Error('Retry must request the complete package without a Range header')
    }
    if (staged.length !== 1 || staged[0] !== check.updateInfo.version) {
      throw new Error('Expected only the verified release to be ready for installation')
    }
    if (damaged && !corruptRange && downloads.length !== 1) {
      throw new Error('Expected one complete response without a second download')
    }
    if (!progress.length || progress.at(-1) !== payload.length) {
      throw new Error('Native progress did not complete')
    }
    await writeFile(
      join(root, 'result.json'),
      JSON.stringify(
        {
          passed: true,
          damaged,
          electron: process.versions.electron,
          nativeUpdater,
          rejectedProgress,
          staged,
          cases: corruptRange
            ? ['corrupt-range-rejected-and-removed', 'full-retry-staged-and-verified']
            : damaged
              ? ['damaged-prefix-replaced-by-full-response', 'native-staging-sha512-and-progress']
              : [
                  'feed-retirement-preserves-inflight-transfer',
                  'mid-body-disconnect-range-resume',
                  'native-staging-sha512-and-progress'
                ],
          requests,
          progress,
          bytes: payload.length,
          sha512,
          boundary:
            'Actual Electron net and NsisUpdater download/staging. Fixture payload; no installer execution or full Workbench UI journey.'
        },
        null,
        2
      )
    )
    console.log(`PASS: native Electron update transport; evidence ${join(root, 'result.json')}`)
  } finally {
    feed.close()
    server.closeAllConnections()
    server.close()
  }
}

void verify()
  .then(() => app.exit(0))
  .catch(async (error: unknown) => {
    console.error(error)
    const reason = error instanceof Error ? error.message : String(error)
    try {
      await writeFile(
        join(root, 'result.json'),
        JSON.stringify(
          {
            passed: false,
            damaged,
            corruptRange,
            electron: process.versions.electron,
            nativeUpdater,
            requests,
            reason
          },
          null,
          2
        )
      )
    } finally {
      app.exit(1)
    }
  })

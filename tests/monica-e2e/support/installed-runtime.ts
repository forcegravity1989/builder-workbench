import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  _electron,
  expect,
  type ElectronApplication,
  type Page,
  type TestInfo
} from '@playwright/test'

const fixture = createRequire(__filename)
export type Setup = { root: string; exe: string; version: string; initial: string; roaming: string }
export type Shell = { app: ElectronApplication; page: Page; pid: number }
type Repo = { id: string; path: string; displayName: string }
export type Profile = { folder: string; repo: Repo; theme: 'dark' | 'light' }

export async function inspectWindows(
  script: 'wizard' | 'native' | 'monica' | 'profile' | 'drag',
  ...args: string[]
) {
  const shell = path.join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const file = path.resolve(__dirname, `installed-${script}.ps1`)
  const result = await promisify(execFile)(
    shell,
    ['-NoProfile', '-NonInteractive', '-File', file, ...args],
    { windowsHide: true, timeout: 330000 }
  )
  return result.stdout.trim()
}

export async function install(
  runId: string,
  stage: 'Old' | 'New' | 'Update' | 'Guard' | 'Profile'
): Promise<Setup> {
  const data: Setup = JSON.parse(await inspectWindows('wizard', '-RunId', runId, '-Stage', stage))
  expect(path.relative(data.root, data.exe)).toBe(path.join('Monica', 'Workbench.exe'))
  expect(path.basename(data.root)).toBe(`MonicaE2E-${runId}`)
  expect(path.relative(process.env.APPDATA!, data.roaming)).toBe('')
  return data
}

export function seed(setup: Setup, product: 'workbench' | 'orca'): Profile {
  const tools = fixture('../../tools/win-update-e2e/onboarding-profile.mjs')
  const folder = path.join(setup.roaming, product)
  expect(existsSync(folder)).toBe(false)
  const repo: Repo = tools.createSeededRepo(path.join(setup.root, `${product}-repo`))
  repo.displayName = `${product}-project`
  const theme = product === 'workbench' ? 'dark' : 'light'
  const data = tools.buildFreshProfile({ repo })
  data.settings.theme = theme
  data.settings.telemetry.optedIn = false
  mkdirSync(folder)
  writeFileSync(path.join(folder, 'orca-data.json'), JSON.stringify(data), { flag: 'wx' })
  return { folder, repo, theme }
}

export async function withProgram<T>(exe: string, run: (shell: Shell) => Promise<T>) {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (
      value &&
      !/^(?:ORCA_|WORKBENCH_|VITE_|ELECTRON_|MONICA_E2E_|NODE_OPTIONS|GIT_)/i.test(name)
    ) {
      env[name] = value
    }
  }
  // A hidden launch suppresses the very dialog the recovery journeys must detect.
  if (!/^M137-0[23]$/.test(process.env.MONICA_E2E_CASE ?? '')) {
    env.ORCA_E2E_HEADFUL = '1'
  }
  const app = await _electron.launch({ executablePath: exe, args: [], env, timeout: 90000 })
  try {
    const page = await app.firstWindow({ timeout: 90000 })
    await page.waitForLoadState('domcontentloaded')
    const processInfo = await app.evaluate(({ app }) => ({
      pid: process.pid,
      exe: process.execPath,
      packaged: app.isPackaged
    }))
    expect(processInfo.packaged).toBe(true)
    expect(path.relative(realpathSync.native(exe), processInfo.exe)).toBe('')
    return await run({ app, page, pid: processInfo.pid })
  } finally {
    await app.close()
  }
}

export async function readProfile(shell: Shell, profile: Profile) {
  const { app, page } = shell
  const folder = await app.evaluate(({ app }) => app.getPath('userData'))
  expect(path.relative(profile.folder, folder)).toBe('')
  const snapshot = () =>
    page.evaluate(async (id) => {
      const repos = await window.api.repos.list()
      const found = await window.api.worktrees.listDetected({ repoId: id })
      return {
        repos: repos.map((r) => ({ id: r.id, name: r.displayName, path: r.path })),
        theme: (await window.api.settings.get()).theme,
        authoritative: found.authoritative,
        trees: found.worktrees.map((t) => ({ id: t.id, path: t.path, main: t.isMainWorktree }))
      }
    }, profile.repo.id)
  const state = await snapshot()
  expect(state.repos).toHaveLength(1)
  expect(state.repos[0]).toMatchObject({ id: profile.repo.id, name: profile.repo.displayName })
  expect(path.relative(profile.repo.path, state.repos[0].path)).toBe('')
  expect(state.authoritative).toBe(true)
  expect(state.trees).toHaveLength(1)
  expect(state.trees[0].main).toBe(true)
  expect(path.relative(profile.repo.path, state.trees[0].path)).toBe('')
  expect(state.theme).toBe(profile.theme)
  await expect(
    page.locator(`[data-worktree-sidebar] [role=option][data-worktree-id="${state.trees[0].id}"]`)
  ).toBeVisible({ timeout: 30000 })
  return state
}

export async function orcaControl() {
  const exe = process.env.MONICA_E2E_ORCA_EXE
  const expected = process.env.MONICA_E2E_ORCA_SHA256
  if (
    !exe ||
    !expected ||
    !/^([A-Za-z]):[\\/]/.test(exe) ||
    path.basename(exe) !== 'Orca.exe' ||
    !/^\w{64}$/.test(expected)
  ) {
    throw new Error('请指定隔离机上用于对照的 Orca.exe 及可信散列。')
  }
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(exe)) {
    hash.update(bytes)
  }
  expect(hash.digest('hex')).toBe(expected.toLowerCase())
  return exe
}

export async function photo(info: TestInfo, action: string, file: string, detail = false) {
  await info.attach((detail ? '局部-' : '全屏-') + action, { path: file, contentType: 'image/png' })
}

export async function desktopShot(
  shell: Shell,
  info: TestInfo,
  action: string,
  comparison?: string
) {
  const file = info.outputPath(`${comparison ?? action}.png`)
  await shell.page.screenshot({ path: file })
  const label = comparison ? `对照-${action} · ${comparison}` : `全屏-${action}`
  await info.attach(label, { path: file, contentType: 'image/png' })
}

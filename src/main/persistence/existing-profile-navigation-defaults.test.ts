import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  closeTestStores,
  createStore,
  readPersistedState,
  testState,
  writeDataFile
} from './persistence-test-harness'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

describe('Monica existing-profile navigation defaults', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'monica-navigation-defaults-'))
  })

  afterEach(async () => {
    await closeTestStores()
    vi.unstubAllEnvs()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  const legacyProfile = (settings: Record<string, unknown>) => ({
    schemaVersion: 1,
    repos: [],
    worktreeMeta: {},
    settings,
    ui: {},
    githubCache: { pr: {}, issue: {} },
    workspaceSession: {}
  })

  it.each([
    undefined,
    {},
    { experimentalAppRail: false, experimentalActivityCenter: false },
    { experimentalAppRail: false, experimentalActivityCenter: true },
    { experimentalAppRail: true, experimentalActivityCenter: false }
  ])('starts on the left once and remembers subsequent choices (%j)', async (saved) => {
    vi.stubEnv('WORKBENCH_SHELL', '1')
    if (saved) {
      writeDataFile(legacyProfile({ theme: 'dark', ...saved }))
    }
    const store = createStore()
    const initial = {
      experimentalAppRail: true,
      experimentalActivityCenter: true,
      workbenchLeftNavigationMigrated: true
    }
    expect(store.getSettings()).toMatchObject(initial)
    await store.flushAsync()
    await closeTestStores()
    expect(readPersistedState().settings).toMatchObject(initial)
    const reopened = createStore()
    expect(reopened.getSettings()).toMatchObject(initial)
    const activityHidden = { ...initial, experimentalActivityCenter: false }
    reopened.updateSettings({ experimentalActivityCenter: false })
    await reopened.flushAsync()
    await closeTestStores()
    expect(readPersistedState().settings).toMatchObject(activityHidden)
    const withLeftRail = createStore()
    expect(withLeftRail.getSettings()).toMatchObject(activityHidden)
    const disabled = { ...activityHidden, experimentalAppRail: false }
    withLeftRail.updateSettings({ experimentalAppRail: false })
    await withLeftRail.flushAsync()
    await closeTestStores()
    expect(readPersistedState().settings).toMatchObject(disabled)
    expect(createStore().getSettings()).toMatchObject(disabled)
  })
})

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
    { saved: {}, rail: true, activity: true },
    { saved: { experimentalAppRail: false }, rail: false, activity: false },
    { saved: { experimentalActivityCenter: false }, rail: true, activity: false },
    {
      saved: { experimentalAppRail: false, experimentalActivityCenter: false },
      rail: false,
      activity: false
    },
    {
      saved: { experimentalAppRail: false, experimentalActivityCenter: true },
      rail: false,
      activity: true
    }
  ])(
    'fills missing Monica navigation settings and preserves saved values ($saved)',
    async ({ saved, rail, activity }) => {
      vi.stubEnv('WORKBENCH_SHELL', '1')
      writeDataFile(legacyProfile({ theme: 'dark', ...saved }))
      const expected = { experimentalAppRail: rail, experimentalActivityCenter: activity }
      const store = createStore()
      expect(store.getSettings()).toMatchObject(expected)
      await store.flushAsync()
      await closeTestStores()
      expect(readPersistedState().settings).toMatchObject(expected)
      expect(createStore().getSettings()).toMatchObject(expected)
    }
  )
})

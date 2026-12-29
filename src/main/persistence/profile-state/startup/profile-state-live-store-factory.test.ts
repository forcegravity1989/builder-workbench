import { build } from 'esbuild'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { hasProfileStateAuthorityMarker } from '../database/profile-state-authority-marker'
import {
  openProfileStateDatabase,
  openProfileStateDatabaseReadOnly
} from '../database/profile-state-database'
import {
  PROFILE_STATE_DATABASE_SCHEMA_VERSION,
  PROFILE_STATE_DOCUMENT_PARTS_TABLE
} from '../database/profile-state-database-schema'
import { ProfileStateDatabaseOpenError } from '../database/profile-state-database-errors'
import {
  hashProfileStatePayload,
  ProfileStateDocumentCorruptionError
} from '../documents/profile-state-document-validation'
import { importProfileStateJson } from '../documents/profile-state-documents'
import { ProfileStateRecoveryRequiredError } from '../recovery/profile-state-recovery-required'
import { ProfileStateWriterError } from '../writer/profile-state-writer-errors'
import { createLiveProfileStateStore } from './profile-state-live-store-factory'
import {
  formatProfileStateStartupFailure,
  isDivergedProfileStateFailure,
  profileStateStartupFailureClass
} from './profile-state-startup-failure'
import {
  chooseProfileStateCopy,
  readProfileStateCopySavedTimes
} from './profile-state-startup-recovery-dialog'

let bundleRoot: string
let workerPath: string
const roots: string[] = []

beforeAll(async () => {
  bundleRoot = mkdtempSync(join(tmpdir(), 'orca-live-store-bundle-'))
  workerPath = join(bundleRoot, 'profile-state-writer-worker-entry.js')
  await build({
    entryPoints: [
      resolve('src/main/persistence/profile-state/writer/profile-state-writer-worker-entry.ts')
    ],
    outfile: workerPath,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    logLevel: 'silent'
  })
})

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})
afterAll(() => rmSync(bundleRoot, { recursive: true, force: true }))

function profileFixture(
  options: {
    corruptUnusedTable?: boolean
    divergedJson?: boolean
    schemaVersion?: number
  } = {}
) {
  const root = mkdtempSync(join(tmpdir(), 'orca-live-corrupt-'))
  roots.push(root)
  const profileId = 'live-corrupt-test'
  const dir = options.divergedJson ? join(root, 'profiles', profileId) : root
  mkdirSync(dir, { recursive: true })
  const databaseFile = join(dir, 'profile-state.db')
  const dataFile = join(dir, 'orca-data.json')
  const opened = openProfileStateDatabase(databaseFile, profileId)
  let pageSize: number
  let unusedRootPage: number
  try {
    const initialJson = JSON.stringify({ settings: { theme: 'dark' } })
    importProfileStateJson(
      opened.db,
      initialJson,
      options.divergedJson
        ? { acceptedLegacyJsonHash: hashProfileStatePayload(initialJson) }
        : undefined
    )
    if (options.schemaVersion !== undefined) {
      opened.db.pragma(`user_version = ${options.schemaVersion}`)
    }
    opened.db.pragma('wal_checkpoint(TRUNCATE)')
    pageSize = Number(opened.db.pragma('page_size', { simple: true }))
    const row = opened.db
      .prepare('SELECT rootpage FROM sqlite_master WHERE name = ?')
      .get(PROFILE_STATE_DOCUMENT_PARTS_TABLE)
    if (
      typeof row !== 'object' ||
      row === null ||
      !('rootpage' in row) ||
      typeof row.rootpage !== 'number'
    ) {
      throw new Error('Expected rootpage for unused profile_state_document_parts table')
    }
    unusedRootPage = row.rootpage
  } finally {
    opened.db.close()
  }
  if (options.divergedJson) {
    writeFileSync(dataFile, JSON.stringify({ settings: { theme: 'older-build-edit' } }))
  }
  if (options.corruptUnusedTable) {
    const bytes = readFileSync(databaseFile)
    bytes[(unusedRootPage - 1) * pageSize] = 0xff
    writeFileSync(databaseFile, bytes)
  }
  return { root, dataFile, databaseFile, profileId }
}

describe('live profile state store deferred integrity verification', () => {
  it('wraps worker quick_check corruption in ProfileStateRecoveryRequiredError without writing .authority', async () => {
    const { dataFile, databaseFile, profileId } = profileFixture({ corruptUnusedTable: true })

    const unchecked = openProfileStateDatabaseReadOnly(databaseFile, profileId, {
      verifyIntegrity: false
    })
    unchecked.db.close()

    expect(() => openProfileStateDatabaseReadOnly(databaseFile, profileId)).toThrow(
      ProfileStateDatabaseOpenError
    )

    const error = await createLiveProfileStateStore(
      { dataFile, databaseFile, profileId },
      { workerPath }
    ).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ProfileStateRecoveryRequiredError)
    if (!(error instanceof ProfileStateRecoveryRequiredError)) {
      throw new Error('Expected ProfileStateRecoveryRequiredError')
    }
    expect(error.databaseFile).toBe(databaseFile)
    expect(error.profileId).toBe(profileId)
    expect(error.cause).toBeInstanceOf(ProfileStateDatabaseOpenError)
    if (!(error.cause instanceof ProfileStateDatabaseOpenError)) {
      throw new Error('Expected ProfileStateDatabaseOpenError cause from writer worker')
    }
    expect(error.cause.code).toBe('unreadable')
    expect(profileStateStartupFailureClass(error)).toBe('recovery-required')
    expect(formatProfileStateStartupFailure(error)).toContain(
      'Orca cannot safely open the active profile because its SQLite state is unreadable.'
    )
    expect(hasProfileStateAuthorityMarker(databaseFile)).toBe(false)
  })

  it('defaults to the newer divergent copy and quits when the save times cannot be ordered', async () => {
    const { root, dataFile, databaseFile, profileId } = profileFixture({ divergedJson: true })
    const error = await createLiveProfileStateStore(
      { dataFile, databaseFile, profileId },
      { workerPath }
    ).catch((caught: unknown) => caught)
    expect(isDivergedProfileStateFailure(error)).toBe(true)
    writeFileSync(
      join(root, 'orca-profile-index.json'),
      JSON.stringify({ activeProfileId: profileId, profiles: [{ id: profileId }] })
    )

    async function check(
      times: ReturnType<typeof readProfileStateCopySavedTimes>,
      expected: number
    ) {
      const choice = await chooseProfileStateCopy({
        ...times,
        translate: (key, _fallback, args) => [key, args?.format].filter(Boolean).join(':'),
        showMessageBox: async ({ buttons, defaultId, cancelId }) => {
          expect(buttons).toEqual([
            expected === 0
              ? 'profileState.copyChoice.useRecommendedCopy:SQLite'
              : 'profileState.copyChoice.useCopy:SQLite',
            expected === 1
              ? 'profileState.copyChoice.useRecommendedCopy:JSON'
              : 'profileState.copyChoice.useCopy:JSON',
            'profileState.copyChoice.quitButton'
          ])
          expect(defaultId).toBe(expected)
          expect(cancelId).toBe(2)
          return { response: defaultId ?? -1, checkboxChecked: false }
        }
      })
      expect(choice).toBe(['current-sqlite', 'current-json', undefined][expected])
    }

    const older = new Date('2026-01-01T10:00:00Z')
    const newer = new Date('2026-01-01T11:00:00Z')
    for (const [sqlite, json, expected] of [
      [older, newer, 1],
      [newer, older, 0],
      [newer, newer, 2]
    ] as const) {
      for (const file of [databaseFile, `${databaseFile}-wal`, `${databaseFile}-journal`]) {
        if (existsSync(file)) {
          utimesSync(file, sqlite, sqlite)
        }
      }
      utimesSync(dataFile, json, json)
      const times = readProfileStateCopySavedTimes(root)
      expect(times).toEqual({ sqliteSavedAt: sqlite, jsonSavedAt: json })
      await check(times, expected)
    }
    await check({ jsonSavedAt: newer }, 2)
    await check({ sqliteSavedAt: newer }, 2)
  })

  it('requires recovery instead of copy-choice or newer-schema when corruption accompanies diverged JSON or future schema', async () => {
    const diverged = profileFixture({ corruptUnusedTable: true, divergedJson: true })
    const divergedError = await createLiveProfileStateStore(
      {
        dataFile: diverged.dataFile,
        databaseFile: diverged.databaseFile,
        profileId: diverged.profileId
      },
      { workerPath }
    ).catch((caught: unknown) => caught)
    expect(divergedError).toBeInstanceOf(ProfileStateRecoveryRequiredError)
    expect(profileStateStartupFailureClass(divergedError)).toBe('recovery-required')

    const future = profileFixture({
      corruptUnusedTable: true,
      schemaVersion: PROFILE_STATE_DATABASE_SCHEMA_VERSION + 1
    })
    const futureError = await createLiveProfileStateStore(
      {
        dataFile: future.dataFile,
        databaseFile: future.databaseFile,
        profileId: future.profileId
      },
      { workerPath }
    ).catch((caught: unknown) => caught)
    expect(futureError).toBeInstanceOf(ProfileStateRecoveryRequiredError)
    expect(profileStateStartupFailureClass(futureError)).toBe('recovery-required')
    expect(futureError).not.toBeInstanceOf(ProfileStateDocumentCorruptionError)
  })

  it('distinguishes pre-ready worker exit on corrupt vs healthy databases', async () => {
    const corrupt = profileFixture({ corruptUnusedTable: true })
    const crashingWorker = join(corrupt.root, 'crash-worker.cjs')
    writeFileSync(crashingWorker, 'process.exit(27)\n')

    const corruptError = await createLiveProfileStateStore(
      {
        dataFile: corrupt.dataFile,
        databaseFile: corrupt.databaseFile,
        profileId: corrupt.profileId
      },
      { workerPath: crashingWorker }
    ).catch((caught: unknown) => caught)
    expect(corruptError).toBeInstanceOf(ProfileStateRecoveryRequiredError)
    expect(profileStateStartupFailureClass(corruptError)).toBe('recovery-required')

    const healthy = profileFixture()
    const healthyError = await createLiveProfileStateStore(
      {
        dataFile: healthy.dataFile,
        databaseFile: healthy.databaseFile,
        profileId: healthy.profileId
      },
      { workerPath: crashingWorker }
    ).catch((caught: unknown) => caught)
    expect(healthyError).toBeInstanceOf(ProfileStateWriterError)
    expect(profileStateStartupFailureClass(healthyError)).toBe('writer-unavailable')
    expect(existsSync(`${healthy.databaseFile}.authority`)).toBe(false)
  })
})

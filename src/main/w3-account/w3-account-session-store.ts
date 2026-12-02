// Why: the W3 login must reuse one dedicated persistent browser session per Orca
// profile across restarts. The mapping is persisted by Orca profile id — never by
// label — so a same-named profile can't be mistaken for another profile's session.
// The registry is injected so this module stays free of electron imports.
import { readFileSync } from 'node:fs'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'
import { join } from 'node:path'
import type {
  BrowserSessionProfile,
  BrowserSessionProfileCreateOptions
} from '../../shared/browser/workspaces/browser-workspace-types'

const FILE_NAME = 'w3-account-session.json'
const SCHEMA_VERSION = 1

export type W3SessionState = {
  schemaVersion: number
  byOrcaProfileId: Record<string, string>
  /**
   * Orca profile ids whose user explicitly signed out. Suppresses every
   * automatic bridge (startup and periodic) until the user signs in again, so
   * a restart cannot resurrect a sign-out. Absent in files written before this
   * field existed, which reads as "no suppression".
   */
  autoBridgeSuppressed: string[]
}

/** Minimal surface of the browser session registry that the W3 flow needs. */
export type W3SessionRegistry = {
  getProfile(profileId: string): { id: string; partition: string } | null
  createProfile(
    scope: 'isolated' | 'imported',
    label: string,
    owner?: BrowserSessionProfile['owner'],
    options?: BrowserSessionProfileCreateOptions
  ): Promise<{ id: string; partition: string } | null>
}

export function w3SessionStatePath(profileDirectory: string): string {
  return join(profileDirectory, FILE_NAME)
}

function emptyState(): W3SessionState {
  return { schemaVersion: SCHEMA_VERSION, byOrcaProfileId: {}, autoBridgeSuppressed: [] }
}

export function readW3SessionState(profileDirectory: string): W3SessionState {
  let contents: string
  try {
    contents = readFileSync(w3SessionStatePath(profileDirectory), 'utf8')
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return emptyState()
    }
    throw error
  }
  const raw = JSON.parse(contents) as Partial<W3SessionState> | null
  if (
    raw?.schemaVersion !== SCHEMA_VERSION ||
    !raw.byOrcaProfileId ||
    typeof raw.byOrcaProfileId !== 'object' ||
    Array.isArray(raw.byOrcaProfileId) ||
    (raw.autoBridgeSuppressed !== undefined &&
      (!Array.isArray(raw.autoBridgeSuppressed) ||
        raw.autoBridgeSuppressed.some((id) => typeof id !== 'string' || id === '')))
  ) {
    throw new Error('invalid_w3_session_state')
  }
  const byOrcaProfileId = Object.fromEntries(
    Object.entries(raw.byOrcaProfileId).filter(([, id]) => typeof id === 'string' && id !== '')
  )
  return {
    schemaVersion: SCHEMA_VERSION,
    byOrcaProfileId,
    autoBridgeSuppressed: raw.autoBridgeSuppressed ?? []
  }
}

/** Whether this Orca profile's user explicitly signed out of W3. */
export function readAutoBridgeSuppressed(profileDirectory: string, orcaProfileId: string): boolean {
  return readW3SessionState(profileDirectory).autoBridgeSuppressed.includes(orcaProfileId)
}

/**
 * Record or lift the explicit sign-out for this Orca profile. Lifting happens on
 * the next user-driven sign-in, which is what re-enables the automatic bridges.
 */
export function writeAutoBridgeSuppressed(
  profileDirectory: string,
  orcaProfileId: string,
  suppressed: boolean
): void {
  const state = readW3SessionState(profileDirectory)
  const present = state.autoBridgeSuppressed.includes(orcaProfileId)
  if (present === suppressed) {
    return
  }
  state.autoBridgeSuppressed = suppressed
    ? [...state.autoBridgeSuppressed, orcaProfileId]
    : state.autoBridgeSuppressed.filter((id) => id !== orcaProfileId)
  writeW3SessionState(profileDirectory, state)
}

function writeW3SessionState(profileDirectory: string, state: W3SessionState): void {
  writeFileAtomically(w3SessionStatePath(profileDirectory), JSON.stringify(state))
}

/**
 * Ensure a stable dedicated W3 browser session profile exists for this Orca profile.
 * Reuses the persisted profile when the registry still knows it; otherwise creates a
 * new isolated profile and rewrites the mapping (covers deletion / invalidation).
 */
type W3SessionProfileRequest = {
  orcaProfileId: string
  profileDirectory: string
  registry: W3SessionRegistry
}
type W3SessionProfile = { profileId: string; partition: string }
const pendingProfiles = new Map<string, Promise<W3SessionProfile>>()

export function ensureW3SessionProfile(args: W3SessionProfileRequest): Promise<W3SessionProfile> {
  const key = JSON.stringify([args.profileDirectory, args.orcaProfileId])
  const pending = pendingProfiles.get(key)
  if (pending) {
    return pending
  }
  const result = loadOrCreateW3SessionProfile(args).finally(() => {
    pendingProfiles.delete(key)
  })
  pendingProfiles.set(key, result)
  return result
}

async function loadOrCreateW3SessionProfile(
  args: W3SessionProfileRequest
): Promise<W3SessionProfile> {
  const state = readW3SessionState(args.profileDirectory)
  const existingId = state.byOrcaProfileId[args.orcaProfileId]
  if (existingId) {
    const existing = args.registry.getProfile(existingId)
    if (existing) {
      return { profileId: existing.id, partition: existing.partition }
    }
  }
  const created = await args.registry.createProfile('isolated', 'W3 Account', undefined, {
    internal: true
  })
  if (!created) {
    throw new Error('w3_session_profile_unavailable')
  }
  // Re-read after the await: the explicit sign-out flag shares this file, and a
  // write that landed while createProfile was in flight must not be clobbered
  // by the stale snapshot taken before it.
  const fresh = readW3SessionState(args.profileDirectory)
  fresh.byOrcaProfileId[args.orcaProfileId] = created.id
  writeW3SessionState(args.profileDirectory, fresh)
  return { profileId: created.id, partition: created.partition }
}

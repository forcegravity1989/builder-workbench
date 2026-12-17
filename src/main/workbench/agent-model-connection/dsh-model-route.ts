import { dirname, join, relative } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { readDshCredentialRef } from './dsh-credential-file'
import {
  dshProfileRowIds,
  parseDshProfileConfig,
  readDshProfileField,
  type DshProfileConfig
} from './dsh-profile-config'
import { credentialDigest, parseNativeConfig, readPrivateRegularFile } from './native-config'
import { hasCanonicalPath } from './native-credential'
import type { JsonValue, NativeField, NativeSelection, NativeTarget } from './native-target'

const TUI = 'dsh-tui'
const ADAPTER = 'llm-pi-ai'
const DEFAULT = 'agent-default-model'
const PROVIDERS = [ADAPTER, 'config', 'providers']
const MODE_CHOOSING_ROWS = [TUI, ADAPTER, DEFAULT, 'credentials']

type Route = { provider: string; model: string }
type Mapping = Record<string, JsonValue>
type ReadSnapshot = { path: string; digest: string | null; ref?: string }
export type DshModelRouteInspection =
  | { kind: 'ready'; snapshots: ReadSnapshot[]; overridden?: string }
  | { kind: 'unknown' | 'dependent'; path: string }

export function dshProfileLocations(profilePath: string) {
  const dshHome = dirname(dirname(dirname(profilePath)))
  if (
    relative(profilePath, join(dshHome, 'profiles', TUI, 'cordis.patch.yml')) !== '' ||
    relative(dshHome, join(dirname(dshHome), '.dsh')) !== ''
  ) {
    throw new Error('Unresolved Harness profile path')
  }
  return {
    dshHome,
    homePatch: join(dshHome, 'cordis.patch.yml'),
    legacySettings: join(dshHome, 'settings.yaml'),
    credentials: join(dshHome, '.credentials.yaml'),
    preference: join(dirname(dshHome), '.dsh-tui', 'model.json')
  }
}

function isMapping(value: unknown): value is Mapping {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function routeFrom(value: unknown): Route | null {
  return isMapping(value) &&
    typeof value.provider === 'string' &&
    value.provider !== '' &&
    typeof value.model === 'string' &&
    value.model !== ''
    ? { provider: value.provider, model: value.model }
    : null
}

function providerId(selection: NativeSelection): string | null {
  const id = selection.providerId.toLowerCase()
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(id) ? `monica-${id}` : null
}

function routePath(config: DshProfileConfig): string[] {
  // Avoid replacing the bundled TUI config (which supplies workspace and session fields).
  const tui = readDshProfileField(config, [TUI, 'config'])
  return routeFrom(tui) ? [TUI, 'config'] : [DEFAULT, 'config']
}

function assertSupportedProfile(config: DshProfileConfig): void {
  if (dshProfileRowIds(config).includes('credentials')) {
    throw new Error('Harness profile overrides the credential service')
  }
  for (const id of [TUI, ADAPTER, DEFAULT]) {
    const row = readDshProfileField(config, [id])
    if (row !== undefined && (!isMapping(row) || ('config' in row && !isMapping(row.config)))) {
      throw new Error('Harness overrides a model routing plugin')
    }
  }
  const tui = readDshProfileField(config, [TUI, 'config'])
  if (isMapping(tui) && (('backend' in tui && tui.backend !== 'dsh') || 'sessionId' in tui)) {
    throw new Error('Harness profile overrides the fresh native launch')
  }
}

function buildModelFields(
  config: DshProfileConfig,
  selection: NativeSelection,
  ref: string | null
): NativeField[] | null {
  const id = providerId(selection)
  if (!id || selection.protocol !== 'openai-chat') {
    return null
  }
  const route = routePath(config)
  return [
    { path: [...route, 'provider'], value: id },
    { path: [...route, 'model'], value: selection.model },
    {
      path: [...PROVIDERS, id],
      value: {
        api: 'openai-completions',
        baseURL: selection.baseUrl,
        ...(ref ? { apiKeyEnv: ref } : {}),
        models: [{ id: selection.model }],
        // The native TUI otherwise backfills this field on first bind.
        retryPolicy: {
          mode: 'normal',
          maxRetries: 5,
          retryableCodes: [
            'EMPTY_RESPONSE',
            'RATE_LIMIT',
            'SERVER',
            'TIMEOUT',
            'TRANSPORT',
            'STREAM_CLOSED'
          ]
        }
      }
    }
  ]
}

export async function readDshNativeInput(path: string): Promise<string | null> {
  if (!(await hasCanonicalPath(path))) {
    throw new Error('Non-canonical Harness native path')
  }
  return readPrivateRegularFile(path)
}

function snapshot(path: string, value: string | null): ReadSnapshot {
  return { path, digest: value === null ? null : credentialDigest(value) }
}

function providerFor(config: DshProfileConfig, route: Route): Mapping | undefined {
  const provider = readDshProfileField(config, [...PROVIDERS, route.provider])
  return isMapping(provider) &&
    provider.api === 'openai-completions' &&
    typeof provider.baseURL === 'string' &&
    URL.canParse(provider.baseURL) &&
    Array.isArray(provider.models) &&
    provider.models.some((model) => isMapping(model) && model.id === route.model)
    ? provider
    : undefined
}

export async function prepareDshProfileTarget(
  path: string,
  versions: string
): Promise<NativeTarget> {
  const locations = dshProfileLocations(path)
  const config = parseDshProfileConfig(await readDshNativeInput(path))
  assertSupportedProfile(config)
  return {
    path,
    version: versions,
    protocols: ['openai-chat'],
    readers: ['dsh'],
    credential: { kind: 'dsh-ref', path: locations.credentials },
    patches: (selection, ref) => buildModelFields(config, selection, ref)
  }
}

export async function inspectDshModelRoute({
  path,
  before,
  after,
  applied,
  previousUnmanaged
}: {
  path: string
  before: DshProfileConfig
  after: DshProfileConfig
  applied: NativeSelection | null
  previousUnmanaged?: NativeSelection
}): Promise<DshModelRouteInspection> {
  const { homePatch, legacySettings, preference, credentials } = dshProfileLocations(path)
  let readingPath = path
  try {
    assertSupportedProfile(before)
    assertSupportedProfile(after)
    readingPath = homePatch
    const home = await readDshNativeInput(homePatch)
    if (
      dshProfileRowIds(parseDshProfileConfig(home)).some((id) => MODE_CHOOSING_ROWS.includes(id))
    ) {
      return { kind: 'unknown', path: homePatch }
    }
    readingPath = legacySettings
    // The engine imports this file into the active profile on startup.
    if ((await readDshNativeInput(legacySettings)) !== null) {
      return { kind: 'unknown', path: legacySettings }
    }
    if (applied) {
      const configured =
        routeFrom(readDshProfileField(after, [TUI, 'config'])) ??
        routeFrom(readDshProfileField(after, [DEFAULT, 'config']))
      if (configured?.provider !== providerId(applied) || configured?.model !== applied.model) {
        return { kind: 'unknown', path }
      }
    }
    readingPath = preference
    const raw = await readDshNativeInput(preference)
    const snapshots = [
      snapshot(homePatch, home),
      snapshot(legacySettings, null),
      snapshot(preference, raw)
    ]
    if (raw === null) {
      return { kind: 'ready', snapshots }
    }
    // The TUI consumes strict JSON. Reject malformed or duplicate choices rather than assuming
    // the user's standing preference will be ignored by the installed version.
    parseNativeConfig(raw)
    const saved = routeFrom(JSON.parse(raw))
    if (!saved) {
      return { kind: 'unknown', path: preference }
    }
    const old = providerFor(before, saved)
    const next = providerFor(after, saved)
    if (!old) {
      return { kind: 'unknown', path: preference }
    }
    if (typeof old.apiKeyEnv === 'string') {
      readingPath = credentials
      const key = await readDshCredentialRef(credentials, old.apiKeyEnv)
      if (!key) {
        return { kind: 'unknown', path: preference }
      }
      snapshots.push({ ...snapshot(credentials, key), ref: old.apiKeyEnv })
    } else if (
      old.apiKeyEnv !== undefined ||
      !previousUnmanaged ||
      saved.provider !== providerId(previousUnmanaged)
    ) {
      return { kind: 'unknown', path: preference }
    }
    if (!next || !isDeepStrictEqual(next, old)) {
      return { kind: 'dependent', path: preference }
    }
    return {
      kind: 'ready',
      snapshots,
      ...(applied && (saved.provider !== providerId(applied) || saved.model !== applied.model)
        ? { overridden: preference }
        : {})
    }
  } catch {
    return { kind: 'unknown', path: readingPath }
  }
}

export async function dshInputsStillCurrent(snapshots: ReadSnapshot[]): Promise<boolean> {
  try {
    return (
      await Promise.all(
        snapshots.map(async ({ path, digest, ref }) => {
          const value = ref ? await readDshCredentialRef(path, ref) : await readDshNativeInput(path)
          return snapshot(path, value).digest === digest
        })
      )
    ).every(Boolean)
  } catch {
    return false
  }
}

import { mkdir } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { bestEffortFsyncDirectory } from '../../../shared/secure-storage/secure-file-async-write'
import {
  recoverInterruptedGuardedFileOperation,
  removeFileAtomicallyIfUnchanged,
  writeFileAtomicallyIfUnchanged
} from '../../filesystem/atomic-file-publication'
import { fileIdentityKey } from '../../filesystem/file-identity-key'
import type {
  ModelConnectionCredential,
  ModelConnectionError
} from '../../../shared/workbench/agent-model-connection'
import type {
  AppliedConnection,
  ConnectionJournal,
  createConnectionJournal,
  RetiredCredential
} from './connection-journal'
import {
  changedFields,
  credentialDigest,
  parseNativeConfig,
  readPrivateRegularFile,
  type NativeConfig
} from './native-config'
import {
  assertUnusedCredentialPath,
  hasCanonicalPath,
  managedCredentialMatches,
  publishManagedCredential,
  readManagedCredential,
  removeCredentialStage,
  removePrivateStage,
  writePrivateStage
} from './native-credential'

export type JournalStore = ReturnType<typeof createConnectionJournal>
type Pending = NonNullable<ConnectionJournal['pending']>
type Credential = AppliedConnection['credential']
const PRIVATE_PUBLICATION = { credential: true, mode: 0o600 } as const

export class ModelConnectionFailure extends Error {
  constructor(
    readonly code: ModelConnectionError,
    readonly detail?: {
      path?: string
      fields?: string[]
      agents?: AppliedConnection['summary']['agent'][]
    }
  ) {
    super(code)
  }
}

export function publicCredential(credential: Credential): ModelConnectionCredential {
  return credential.kind === 'managed'
    ? { kind: 'managed', path: credential.path }
    : { kind: 'environment', name: credential.name }
}

export async function readNativeConfig(path: string): Promise<NativeConfig> {
  if (!(await hasCanonicalPath(path))) {
    throw new ModelConnectionFailure('conflict', { path })
  }
  return parseNativeConfig(await readPrivateRegularFile(path))
}

function mentionsCredential(node: NativeConfig['root'], name: string): boolean {
  return (
    (node.type === 'string' && String(node.value).toLowerCase().includes(name)) ||
    (node.children?.some((child) => mentionsCredential(child, name)) ?? false)
  )
}

async function retireCredential(
  { configPath, path, digest }: RetiredCredential,
  connections: AppliedConnection[]
): Promise<void> {
  if (
    connections.some(
      (entry) =>
        entry.credential.kind === 'managed' &&
        fileIdentityKey(entry.credential.path) === fileIdentityKey(path)
    )
  ) {
    return
  }
  if (!(await hasCanonicalPath(path))) {
    throw new ModelConnectionFailure('conflict', { path })
  }
  recoverInterruptedGuardedFileOperation(path, PRIVATE_PUBLICATION)
  // An unrelated config field can reuse this key file. Treat any mention as external ownership.
  const config = await readNativeConfig(configPath)
  if (mentionsCredential(config.root, basename(path).toLowerCase())) {
    return
  }
  const raw = await readManagedCredential(path)
  if (
    raw !== null &&
    credentialDigest(raw) === digest &&
    !removeFileAtomicallyIfUnchanged(path, raw, PRIVATE_PUBLICATION)
  ) {
    throw new ModelConnectionFailure('conflict', { path })
  }
}

async function cleanRetired(journal: JournalStore, state: ConnectionJournal): Promise<void> {
  if (!state.retired?.length) {
    return
  }
  const remaining: RetiredCredential[] = []
  for (const credential of state.retired) {
    try {
      await retireCredential(credential, state.connections)
    } catch {
      remaining.push(credential)
    }
  }
  if (remaining.length !== state.retired.length) {
    await journal.save({ ...state, retired: remaining })
  }
}

export async function recoverConnection(
  journal: JournalStore,
  state: ConnectionJournal
): Promise<ConnectionJournal> {
  const pending = state.pending
  if (!pending) {
    await cleanRetired(journal, state).catch(() => undefined)
    return state
  }
  const { path, configStage, before, after, agent, next } = pending
  if (!(await hasCanonicalPath(path))) {
    throw new ModelConnectionFailure('conflict', { path })
  }
  if (configStage) {
    await removePrivateStage(configStage)
  }
  if (next?.credential.kind === 'managed') {
    await removeCredentialStage(next.credential.path)
  }
  recoverInterruptedGuardedFileOperation(path, PRIVATE_PUBLICATION)
  const config = await readNativeConfig(path)
  const beforeChanges = changedFields(config, before)
  const afterChanges = changedFields(config, after)
  const afterMatches =
    afterChanges.length === 0 && (!next || (await managedCredentialMatches(next.credential)))
  const previous = state.connections.find((entry) => entry.summary.agent === agent)
  let connections = state.connections
  let displaced: Credential | undefined
  if (afterMatches) {
    connections = state.connections.filter((entry) => entry.summary.agent !== agent)
    if (next) {
      connections.push(next)
    }
    displaced = previous?.credential
  } else if (
    beforeChanges.length === 0 &&
    (!previous || (await managedCredentialMatches(previous.credential)))
  ) {
    displaced = next?.credential
  } else {
    throw new ModelConnectionFailure('unknown', { path, fields: afterChanges })
  }
  const retired = [...(state.retired ?? [])]
  if (displaced?.kind === 'managed') {
    retired.push({ configPath: path, path: displaced.path, digest: displaced.digest })
  }
  const recovered: ConnectionJournal = { version: 1, connections, retired }
  await journal.save(recovered)
  await cleanRetired(journal, recovered).catch(() => undefined)
  return recovered
}

export async function publishNativeConnection(
  journal: JournalStore,
  state: ConnectionJournal,
  pending: Pending,
  config: NativeConfig,
  contents: string | null,
  key: string | undefined
): Promise<void> {
  const { path, next, configStage } = pending
  const credential = next?.credential
  if (credential?.kind === 'managed') {
    await assertUnusedCredentialPath(credential.path)
  }
  if (
    configStage &&
    (!(await hasCanonicalPath(configStage)) || (await readPrivateRegularFile(configStage)) !== null)
  ) {
    throw new ModelConnectionFailure('conflict', { path })
  }
  const inFlight = { ...state, pending }
  await journal.save(inFlight)
  if (credential?.kind === 'managed') {
    if (!key || !(await publishManagedCredential(credential, key))) {
      throw new ModelConnectionFailure('credential-unverified', { path: credential.path })
    }
  }
  if (!(await hasCanonicalPath(path))) {
    throw new ModelConnectionFailure('conflict', { path })
  }
  if (contents !== config.text) {
    const directory = dirname(path)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    if (contents !== null && (!configStage || !(await writePrivateStage(configStage, contents)))) {
      throw new ModelConnectionFailure('unknown', { path })
    }
    if (!(await hasCanonicalPath(path))) {
      throw new ModelConnectionFailure('conflict', { path })
    }
    const written =
      contents !== null
        ? writeFileAtomicallyIfUnchanged(path, config.text, contents, {
            ...PRIVATE_PUBLICATION,
            stagedPath: configStage
          })
        : config.text !== null &&
          removeFileAtomicallyIfUnchanged(path, config.text, PRIVATE_PUBLICATION)
    if (!written) {
      throw new ModelConnectionFailure('conflict', { path })
    }
    await bestEffortFsyncDirectory(directory)
  }
  const recovered = await recoverConnection(journal, inFlight)
  const applied = recovered.connections.find((entry) => entry.summary.agent === pending.agent)
  if (next ? applied?.credential !== next.credential : applied !== undefined) {
    throw new ModelConnectionFailure('unknown', { path })
  }
}

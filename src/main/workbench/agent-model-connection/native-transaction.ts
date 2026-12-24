import { lstat, mkdir, readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { bestEffortFsyncDirectory } from '../../../shared/secure-storage/secure-file-async-write'
import {
  recoverInterruptedGuardedFileOperation,
  removeFileAtomicallyIfUnchanged,
  writeFileAtomicallyIfUnchanged
} from '../../filesystem/atomic-file-publication'
import { fileIdentityKey } from '../../filesystem/file-identity-key'
import type {
  ModelConnectionAgent,
  ModelConnectionCredential,
  ModelConnectionError,
  ModelConnectionResult
} from '../../../shared/workbench/agent-model-connection'
import type {
  AppliedConnection,
  ConnectionJournal,
  createConnectionJournal,
  RetiredCredential
} from './connection-journal'
import { publishDshCredentialRef, recoverDshCredentialRef } from './dsh-credential-file'
import { parseDshProfileConfig } from './dsh-profile-config'
import { parseGrokConfig } from './grok-config'
import type { CopilotRegistryPlan } from './copilot-registry'
import {
  finishRegistry,
  prepareRegistry,
  publishRegistryBridge,
  registryBridgeMatches
} from './copilot-registry-publication'
import { retireDshCredential } from './dsh-retired-credential'
import {
  changedFields,
  credentialDigest,
  isAbsent,
  parseNativeConfig,
  readPrivateRegularFile,
  type NativeConfig
} from './native-config'
import {
  assertUnusedCredentialPath,
  hasCanonicalPath,
  publishManagedCredential,
  readManagedCredential,
  removeCredentialStage,
  removePrivateStage,
  writePrivateStage
} from './native-credential'
import { connectionOwnerAtPath } from './connection-owner'
import { managedCredentialMatches } from './native-credential-state'

export type JournalStore = ReturnType<typeof createConnectionJournal>
type Pending = NonNullable<ConnectionJournal['pending']>
type Credential = AppliedConnection['credential']
// A recreated config does not replace the only copy of unrelated settings in the held file.
const CONFIG_PUBLICATION = { mode: 0o600 } as const
const CREDENTIAL_PUBLICATION = { ...CONFIG_PUBLICATION, credential: true } as const

export class ModelConnectionFailure extends Error {
  constructor(
    readonly code: ModelConnectionError,
    readonly detail?: Omit<Extract<ModelConnectionResult<unknown>, { ok: false }>, 'ok' | 'code'>
  ) {
    super(code)
  }
}

export function publicCredential(credential: Credential): ModelConnectionCredential {
  if (credential.kind === 'unmanaged') {
    return credential
  }
  return credential.kind === 'settings' || credential.kind === 'inline-byok'
    ? { kind: 'settings', path: credential.path }
    : credential.kind === 'environment'
      ? { kind: 'environment', name: credential.name }
      : {
          kind: 'managed',
          path: credential.path,
          ...(credential.kind === 'dsh-ref' ? { ref: credential.ref } : {})
        }
}

export async function readNativeConfig(
  path: string,
  agent?: ModelConnectionAgent
): Promise<NativeConfig> {
  if (!(await hasCanonicalPath(path))) {
    throw new ModelConnectionFailure('conflict', { path })
  }
  const contents = await readPrivateRegularFile(path)
  if (agent === 'grok') {
    return parseGrokConfig(contents)
  }
  return agent === 'dsh' ? parseDshProfileConfig(contents) : parseNativeConfig(contents)
}

function mentionsCredential(
  node: ReturnType<typeof parseNativeConfig>['root'],
  name: string
): boolean {
  return (
    (node.type === 'string' && String(node.value).toLowerCase().includes(name)) ||
    (node.children?.some((child) => mentionsCredential(child, name)) ?? false)
  )
}

async function keptConfigMentionsCredential(configPath: string, name: string): Promise<boolean> {
  const directory = dirname(configPath)
  const prefix = fileIdentityKey(`${configPath}.orca-kept-`)
  const entries = await readdir(directory).catch((error: unknown) => {
    if (isAbsent(error)) {
      return []
    }
    throw error
  })
  for (const entry of entries) {
    const path = join(directory, entry)
    const candidate = fileIdentityKey(path)
    if (
      candidate.startsWith(prefix) &&
      /^[0-9a-f]{16}(?:-\d+)?$/u.test(candidate.slice(prefix.length))
    ) {
      const config = await readNativeConfig(path)
      if (config.kind === 'jsonc' && mentionsCredential(config.root, name)) {
        return true
      }
    }
  }
  return false
}

async function retireCredential(
  { configPath, path, digest }: RetiredCredential,
  connections: AppliedConnection[]
): Promise<boolean> {
  if (
    connections.some(
      (entry) =>
        entry.credential.kind === 'managed' &&
        fileIdentityKey(entry.credential.path) === fileIdentityKey(path)
    )
  ) {
    return true
  }
  if (!(await hasCanonicalPath(path))) {
    throw new ModelConnectionFailure('conflict', { path })
  }
  recoverInterruptedGuardedFileOperation(path, CREDENTIAL_PUBLICATION)
  const raw = await readManagedCredential(path)
  if (raw === null || credentialDigest(raw) !== digest) {
    return true
  }
  const name = basename(path).toLowerCase()
  // Check backups first so a config moved back into place is still seen by live readback.
  if (await keptConfigMentionsCredential(configPath, name)) {
    return false
  }
  // An unrelated config field can reuse this key file. Treat any mention as external ownership.
  const config = await readNativeConfig(configPath)
  if (config.kind === 'jsonc' && mentionsCredential(config.root, name)) {
    return true
  }
  if (!removeFileAtomicallyIfUnchanged(path, raw, CREDENTIAL_PUBLICATION)) {
    throw new ModelConnectionFailure('conflict', { path })
  }
  return true
}

async function cleanRetired(journal: JournalStore, state: ConnectionJournal): Promise<void> {
  if (!state.retired?.length) {
    return
  }
  const remaining: RetiredCredential[] = []
  for (const credential of state.retired) {
    try {
      const retired = credential.ref
        ? await retireDshCredential(credential, credential.ref, state.connections)
        : await retireCredential(credential, state.connections)
      if (!retired) {
        remaining.push(credential)
      }
    } catch {
      remaining.push(credential)
    }
  }
  if (remaining.length !== state.retired.length) {
    await journal.save({ ...state, retired: remaining })
  }
}

async function settleConnection(
  journal: JournalStore,
  state: ConnectionJournal,
  configPath: string,
  connections: AppliedConnection[],
  displaced?: Credential
): Promise<ConnectionJournal> {
  const retired = [...(state.retired ?? [])]
  if (displaced?.kind === 'managed' || displaced?.kind === 'dsh-ref') {
    retired.push({
      configPath,
      path: displaced.path,
      digest: displaced.digest,
      ...(displaced.kind === 'dsh-ref' ? { ref: displaced.ref } : {})
    })
  }
  const settled: ConnectionJournal = { version: 1, connections, retired }
  await journal.save(settled)
  await cleanRetired(journal, settled).catch(() => undefined)
  return settled
}

function findFile(path: string) {
  return lstat(path, { bigint: true }).catch((error: unknown) => {
    if (isAbsent(error)) {
      return null
    }
    throw error
  })
}

async function configStageWasPublished(path: string, stage: string): Promise<boolean> {
  const [target, staged] = await Promise.all([findFile(path), findFile(stage)])
  return (
    target?.isFile() === true &&
    staged?.isFile() === true &&
    target.ino !== 0n &&
    target.ino === staged.ino &&
    target.dev === staged.dev
  )
}

export async function recoverConnection(
  journal: JournalStore,
  state: ConnectionJournal,
  publicationCompleted = false
): Promise<ConnectionJournal> {
  const pending = state.pending
  if (!pending) {
    await cleanRetired(journal, state).catch(() => undefined)
    return state
  }
  const { path, configStage, removesConfig, before, after, agent, next, registry } = pending
  if (!(await hasCanonicalPath(path))) {
    throw new ModelConnectionFailure('conflict', { path })
  }
  const confirmed =
    pending.publicationConfirmed ||
    (publicationCompleted && (!removesConfig || (await findFile(path)) === null)) ||
    (configStage !== undefined && (await configStageWasPublished(path, configStage)))
  if (confirmed && !pending.publicationConfirmed) {
    // Keep proof before deleting the stage or the original held for a removal. For removal, the
    // absent target has already been read back; a recreated file after this point is a newer edit.
    await journal.save({ ...state, pending: { ...pending, publicationConfirmed: true } })
  }
  const finalizeRemoval = removesConfig && confirmed
  recoverInterruptedGuardedFileOperation(path, { ...CONFIG_PUBLICATION, finalizeRemoval })
  if (finalizeRemoval) {
    await bestEffortFsyncDirectory(dirname(path))
  }
  if (configStage) {
    await removePrivateStage(configStage)
  }
  if (next?.credential.kind === 'managed') {
    await removeCredentialStage(next.credential.path)
  } else if (next?.credential.kind === 'dsh-ref') {
    await recoverDshCredentialRef(next.credential.path, next.credential.ref)
  }
  const previous = state.connections.find((entry) =>
    connectionOwnerAtPath(entry.summary, agent, path)
  )
  if (finalizeRemoval) {
    if (registry) {
      await finishRegistry(path, registry, true)
    }
    return settleConnection(
      journal,
      state,
      path,
      state.connections.filter((entry) => !connectionOwnerAtPath(entry.summary, agent, path)),
      previous?.credential
    )
  }
  const config = await readNativeConfig(path, agent)
  const beforeChanges = changedFields(config, before)
  const afterChanges = changedFields(config, after)
  if (registry) {
    if (confirmed && afterChanges.length === 0) {
      await finishRegistry(path, registry, true)
    } else if (!confirmed && beforeChanges.length === 0) {
      await finishRegistry(path, registry, false)
    } else {
      throw new ModelConnectionFailure('unknown', { path, fields: afterChanges })
    }
  }
  const afterMatches =
    confirmed &&
    afterChanges.length === 0 &&
    (!next || (await managedCredentialMatches(next.credential)))
  let connections = state.connections
  let displaced: Credential | undefined
  if (afterMatches) {
    connections = state.connections.filter(
      (entry) => !connectionOwnerAtPath(entry.summary, agent, path)
    )
    if (next) {
      connections.push(next)
    }
    displaced = previous?.credential
  } else if (beforeChanges.length === 0) {
    // Nothing was applied. Keep the existing record even if its key needs repair.
    displaced = next?.credential
  } else {
    throw new ModelConnectionFailure('unknown', { path, fields: afterChanges })
  }
  return settleConnection(journal, state, path, connections, displaced)
}

export async function publishNativeConnection(
  journal: JournalStore,
  state: ConnectionJournal,
  pending: Pending,
  config: NativeConfig,
  contents: string | null,
  key: string | undefined,
  recheckInputs?: () => Promise<void>,
  registryPlan?: CopilotRegistryPlan
): Promise<void> {
  const { path, next, configStage, registry } = pending
  if (registry) {
    if (!registryPlan) {
      throw new ModelConnectionFailure('unknown', { path: registry.path })
    }
    await prepareRegistry(path, registry)
  }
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
  await recheckInputs?.()
  await journal.save(inFlight)
  if (registry && registryPlan) {
    await publishRegistryBridge(path, registry, registryPlan)
  }
  if (credential?.kind === 'managed') {
    if (!key || !(await publishManagedCredential(credential, key))) {
      throw new ModelConnectionFailure('credential-unverified', { path: credential.path })
    }
  } else if (credential?.kind === 'dsh-ref') {
    if (
      !key ||
      !(await publishDshCredentialRef(credential.path, credential.ref, null, key)) ||
      !(await managedCredentialMatches(credential))
    ) {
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
    await recheckInputs?.()
    if (registry && !(await registryBridgeMatches(path, registry))) {
      throw new ModelConnectionFailure('conflict', { path: registry.path })
    }
    const written =
      contents !== null
        ? writeFileAtomicallyIfUnchanged(path, config.text, contents, {
            ...CONFIG_PUBLICATION,
            stagedPath: configStage
          })
        : config.text !== null &&
          removeFileAtomicallyIfUnchanged(path, config.text, {
            ...CONFIG_PUBLICATION,
            retainForRecovery: true
          })
    if (!written) {
      // The guarded operation did not publish. The external value need not match either plan.
      if (configStage) {
        await removePrivateStage(configStage)
      }
      if (registry) {
        await finishRegistry(path, registry, false)
      }
      await settleConnection(journal, state, path, state.connections, credential)
      throw new ModelConnectionFailure('conflict', { path })
    }
    await bestEffortFsyncDirectory(directory)
  }
  const recovered = await recoverConnection(journal, inFlight, true)
  const applied = recovered.connections.find((entry) =>
    connectionOwnerAtPath(entry.summary, pending.agent, path)
  )
  if (next ? applied?.credential !== next.credential : applied !== undefined) {
    throw new ModelConnectionFailure('unknown', { path })
  }
}

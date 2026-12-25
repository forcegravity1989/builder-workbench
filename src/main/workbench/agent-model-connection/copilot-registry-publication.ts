import { lstat, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { bestEffortFsyncDirectory } from '../../../shared/secure-storage/secure-file-async-write'
import {
  recoverInterruptedGuardedFileOperation,
  removeFileAtomicallyIfUnchanged,
  writeFileAtomicallyIfUnchanged
} from '../../filesystem/atomic-file-publication'
import type { ConnectionJournal } from './connection-journal'
import { copilotRegistryPath, type CopilotRegistryPlan } from './copilot-registry'
import { hasCanonicalPath, removePrivateStage, writePrivateStage } from './native-credential'
import { credentialDigest, isAbsent, readPrivateRegularFile } from './native-config'

export type RegistryPublication = NonNullable<NonNullable<ConnectionJournal['pending']>['registry']>
type Phase = 'before' | 'bridge' | 'after'
const phases: Phase[] = ['before', 'bridge', 'after']
const publication = { mode: 0o600 } as const
const digest = (text: string | null) => (text === null ? null : credentialDigest(text))
const stagePath = (registry: RegistryPublication, phase: Phase) =>
  `${registry.path}.monica-${registry.id}.${phase}.staged`

export function registryPublication(plan: CopilotRegistryPlan, id: string): RegistryPublication {
  return {
    path: plan.path,
    id,
    before: digest(plan.before),
    bridge: digest(plan.bridge),
    after: digest(plan.after)
  }
}

async function assertRegistryPath(
  settingsPath: string,
  registry: RegistryPublication
): Promise<void> {
  if (
    registry.path !== copilotRegistryPath(settingsPath) ||
    !(await hasCanonicalPath(registry.path))
  ) {
    throw new Error('Copilot registry path changed')
  }
}

export async function prepareRegistry(
  settingsPath: string,
  registry: RegistryPublication
): Promise<void> {
  await assertRegistryPath(settingsPath, registry)
  for (const phase of phases) {
    const path = stagePath(registry, phase)
    if (!(await hasCanonicalPath(path)) || (await readPrivateRegularFile(path)) !== null) {
      throw new Error('Copilot registry stage already exists')
    }
  }
}

export async function publishRegistryBridge(
  settingsPath: string,
  registry: RegistryPublication,
  plan: CopilotRegistryPlan
): Promise<void> {
  await assertRegistryPath(settingsPath, registry)
  if (digest(await readPrivateRegularFile(registry.path)) !== registry.before) {
    throw new Error('Copilot registry changed')
  }
  await mkdir(dirname(registry.path), { recursive: true, mode: 0o700 })
  for (const phase of phases) {
    const text = plan[phase]
    const needed =
      phase === 'bridge' ? registry.bridge !== registry.before : registry[phase] !== registry.bridge
    if (text !== null && needed && !(await writePrivateStage(stagePath(registry, phase), text))) {
      throw new Error('Cannot stage Copilot registry')
    }
  }
  await bestEffortFsyncDirectory(dirname(registry.path))
  await writePhase(registry, plan.before, 'bridge')
}

async function writePhase(
  registry: RegistryPublication,
  current: string | null,
  phase: Phase
): Promise<void> {
  const expected = registry[phase]
  if (digest(current) === expected) {
    return
  }
  const stage = stagePath(registry, phase)
  const next = expected === null ? null : await readPrivateRegularFile(stage)
  if (digest(next) !== expected || !(await hasCanonicalPath(registry.path))) {
    throw new Error('Copilot registry stage is missing or changed')
  }
  const written =
    next === null
      ? current !== null && removeFileAtomicallyIfUnchanged(registry.path, current, publication)
      : writeFileAtomicallyIfUnchanged(registry.path, current, next, {
          ...publication,
          stagedPath: stage
        })
  if (!written) {
    throw new Error('Copilot registry changed during publication')
  }
  if (next !== null) {
    await removePrivateStage(stage)
  }
  await bestEffortFsyncDirectory(dirname(registry.path))
  if (digest(await readPrivateRegularFile(registry.path)) !== expected) {
    throw new Error('Copilot registry readback changed')
  }
}

export async function registryBridgeMatches(
  settingsPath: string,
  registry: RegistryPublication
): Promise<boolean> {
  await assertRegistryPath(settingsPath, registry)
  return digest(await readPrivateRegularFile(registry.path)) === registry.bridge
}

async function recoverRegistryFile(registry: RegistryPublication): Promise<void> {
  recoverInterruptedGuardedFileOperation(registry.path, publication)
  const stat = (path: string) =>
    lstat(path, { bigint: true }).catch((error: unknown) => {
      if (isAbsent(error)) {
        return null
      }
      throw error
    })
  const live = await stat(registry.path)
  if (live?.isFile() && live.ino !== 0n && live.nlink > 1n) {
    for (const phase of phases) {
      const path = stagePath(registry, phase)
      const stage = await stat(path)
      if (stage?.isFile() && stage.ino === live.ino && stage.dev === live.dev) {
        await removePrivateStage(path)
      }
    }
  }
}

export async function finishRegistry(
  settingsPath: string,
  registry: RegistryPublication,
  keepNew: boolean
): Promise<void> {
  await assertRegistryPath(settingsPath, registry)
  await recoverRegistryFile(registry)
  const current = await readPrivateRegularFile(registry.path)
  const phase = keepNew ? 'after' : 'before'
  // Never roll an externally edited registry back to an older full-file snapshot.
  if (digest(current) !== registry[phase] && digest(current) !== registry.bridge) {
    throw new Error('Copilot registry changed during recovery')
  }
  await writePhase(registry, current, phase)
  for (const name of phases) {
    await removePrivateStage(stagePath(registry, name))
  }
}

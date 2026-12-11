import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  requiresModelConnectionExit,
  type ModelConnectionAgent,
  type ModelConnectionCommitInput,
  type ModelConnectionInspection,
  type ModelConnectionOverview,
  type ModelConnectionPreview,
  type ModelConnectionPreviewInput,
  type ProviderSummary
} from '../../../shared/workbench/agent-model-connection'
import { fileIdentityKey } from '../../filesystem/file-identity-key'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { createConnectionJournal } from './connection-journal'
import { planConnection } from './connection-plan'
import { dshInputsStillCurrent } from './dsh-model-route'
import { canonicalNativePath, changedFields } from './native-config'
import { managedCredentialMatches } from './native-credential-state'
import type { NativeAvailability } from './native-target'
import {
  ModelConnectionFailure,
  publicCredential,
  publishNativeConnection,
  readNativeConfig,
  recoverConnection
} from './native-transaction'

type Plan = Awaited<ReturnType<typeof planConnection>>
type PreviewEntry = {
  input: ModelConnectionPreviewInput
  reviewed: Pick<Plan, 'credentialId' | 'pending' | 'entry' | 'routeSnapshots'>
  expires: number
}

function reviewedEntry({ summary, credential, fields, version, readers }: Plan['entry']) {
  return { summary, credential, fields, version, readers }
}

export function createModelConnections({
  file,
  resolveNativeTarget,
  getProvider
}: {
  file: string
  resolveNativeTarget(agent: ModelConnectionAgent): Promise<NativeAvailability>
  getProvider(id: string): Promise<(ProviderSummary & { key: string }) | null>
}) {
  const journal = createConnectionJournal(file)
  const previews = new Map<string, PreviewEntry>()
  const transaction = <T>(run: () => Promise<T>): Promise<T> => withFileTransactionLock(file, run)
  const resolvePlan = (
    input: ModelConnectionPreviewInput,
    credentialId?: ReturnType<typeof randomUUID>
  ) =>
    journal
      .read()
      .then((state) =>
        planConnection(
          state,
          input,
          () => resolveNativeTarget(input.agent),
          getProvider,
          credentialId
        )
      )

  async function recover(): Promise<void> {
    const state = await journal.read()
    if (state.pending || state.retired?.length) {
      await transaction(async () => {
        await recoverConnection(journal, await journal.read())
      })
    }
  }

  async function list(): Promise<Omit<ModelConnectionOverview, 'providers'>> {
    let state = await journal.read()
    if (state.pending || state.retired?.length) {
      state = await transaction(async () => recoverConnection(journal, await journal.read())).catch(
        () => journal.read()
      )
    }
    const connectionIssues: ModelConnectionOverview['connectionIssues'] = {}
    await Promise.all(
      state.connections.map(async (entry) => {
        const { agent, path } = entry.summary
        try {
          const config = await readNativeConfig(path, agent)
          const changed = changedFields(
            config,
            entry.fields.map(({ path, after }) => ({ path, value: after }))
          )
          const { credential } = entry
          if (changed.length) {
            connectionIssues[agent] = 'conflict'
          } else if (credential.kind === 'environment') {
            const availability = await resolveNativeTarget(agent)
            if (availability.kind === 'ready') {
              const active = availability.target
              if (
                fileIdentityKey(await canonicalNativePath(active.path)) === fileIdentityKey(path) &&
                (active.credential.kind !== 'environment' ||
                  active.credential.name !== credential.name ||
                  active.credential.activeDigest !== credential.digest)
              ) {
                connectionIssues[agent] = 'credential'
              }
            }
          } else if (!(await managedCredentialMatches(credential).catch(() => false))) {
            // Native fields are known: a missing or unreadable key must not hide Disconnect.
            connectionIssues[agent] = 'conflict'
          }
        } catch {
          connectionIssues[agent] = 'unknown'
        }
      })
    )
    if (state.pending) {
      connectionIssues[state.pending.agent] = 'unknown'
    }
    return { connections: state.connections.map(({ summary }) => summary), connectionIssues }
  }

  async function assertProviderUnused(providerId: string): Promise<void> {
    const { connections, pending } = await journal.read()
    const references = pending?.next ? [...connections, pending.next] : connections
    const agents = [
      ...new Set(
        references
          .filter(({ summary }) => summary.providerId === providerId)
          .map(({ summary }) => summary.agent)
      )
    ]
    if (agents.length) {
      throw new ModelConnectionFailure('in-use', { agents })
    }
  }

  return {
    list,
    recover,
    transaction,
    assertProviderUnused,
    async inspect(agent: ModelConnectionAgent): Promise<ModelConnectionInspection> {
      const availability = await resolveNativeTarget(agent)
      if (availability.kind === 'unavailable') {
        return availability
      }
      const { path, version, protocols, readers, models, credential } = availability.target
      return {
        kind: 'ready',
        path: await canonicalNativePath(path),
        version,
        protocols: [...protocols],
        readers,
        ...(models ? { models: [...models] } : {}),
        ...(credential.kind === 'environment'
          ? {
              environmentCredential: {
                name: credential.name,
                available: credential.activeDigest !== null
              }
            }
          : {})
      }
    },
    async preview(input: ModelConnectionPreviewInput): Promise<ModelConnectionPreview> {
      const { credentialId, pending, entry, routeSnapshots } = await resolvePlan(input)
      const token = randomUUID()
      const now = Date.now()
      for (const [id, preview] of previews) {
        if (preview.expires <= now) {
          previews.delete(id)
        }
      }
      if (previews.size >= 32) {
        const oldest = previews.keys().next()
        if (!oldest.done) {
          previews.delete(oldest.value)
        }
      }
      previews.set(token, {
        input,
        reviewed: { credentialId, pending, entry, routeSnapshots },
        expires: now + 300_000
      })
      return {
        token,
        action: input.action,
        path: pending.path,
        version: entry.version,
        readers: entry.readers,
        fields: pending.after.map(({ path }) => path.join('.')),
        credential: publicCredential(entry.credential),
        selection: entry.summary
      }
    },
    async commit({ token, openCodeExited, dshExited }: ModelConnectionCommitInput): Promise<null> {
      const preview = previews.get(token)
      previews.delete(token)
      if (!preview || preview.expires <= Date.now()) {
        throw new ModelConnectionFailure('stale-preview')
      }
      const { agent } = preview.input
      if (requiresModelConnectionExit(agent)) {
        const exited = agent === 'dsh' ? dshExited : openCodeExited
        if (exited !== true) {
          throw new ModelConnectionFailure(
            agent === 'dsh' ? 'dsh-exit-required' : 'opencode-exit-required'
          )
        }
      }
      return transaction(async () => {
        const state = await journal.read()
        const { pending, entry } = preview.reviewed
        const changes = changedFields(await readNativeConfig(pending.path, agent), pending.before)
        if (changes.length) {
          throw new ModelConnectionFailure('conflict', { path: pending.path, fields: changes })
        }
        const plan = await planConnection(
          state,
          preview.input,
          () => resolveNativeTarget(preview.input.agent),
          getProvider,
          preview.reviewed.credentialId
        )
        if (
          !isDeepStrictEqual(reviewedEntry(entry), reviewedEntry(plan.entry)) ||
          !isDeepStrictEqual(pending.after, plan.pending.after) ||
          !isDeepStrictEqual(preview.reviewed.routeSnapshots, plan.routeSnapshots)
        ) {
          throw new ModelConnectionFailure('stale-preview', { path: pending.path })
        }
        const concurrentChanges = changedFields(plan.config, pending.before)
        if (concurrentChanges.length) {
          throw new ModelConnectionFailure('conflict', {
            path: pending.path,
            fields: concurrentChanges
          })
        }
        try {
          await publishNativeConnection(
            journal,
            state,
            plan.pending,
            plan.config,
            plan.contents,
            plan.key,
            plan.routeSnapshots &&
              (async () => {
                if (!(await dshInputsStillCurrent(plan.routeSnapshots!))) {
                  throw new ModelConnectionFailure('stale-preview', { path: pending.path })
                }
              })
          )
        } catch (error) {
          const current = await journal.read().catch(() => null)
          if (current?.pending) {
            await recoverConnection(journal, current).catch(() => undefined)
          }
          throw error
        }
        return null
      })
    }
  }
}

import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  isOpenCodeModelConnectionAgent,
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
import { connectionOwnerAtPath } from './connection-owner'
import { createConnectionJournal } from './connection-journal'
import { nativeConnectionDiffs } from './connection-diff'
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
  reviewed: Pick<
    Plan,
    | 'credentialId'
    | 'pending'
    | 'entry'
    | 'routeSnapshots'
    | 'notices'
    | 'runtimeRevision'
    | 'operationVersion'
  >
  expires: number
}

function reviewedEntry({ summary, credential, fields, version, readers }: Plan['entry']) {
  return { summary, credential, fields, version, readers }
}

export function createModelConnections({
  file,
  resolveNativeTarget,
  getProvider,
  verifyProvider = () => true
}: {
  file: string
  resolveNativeTarget(agent: ModelConnectionAgent): Promise<NativeAvailability>
  getProvider(id: string): Promise<(ProviderSummary & { key: string | null }) | null>
  verifyProvider?(id: string, revision: number, key: string | undefined): boolean | Promise<boolean>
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

  async function list(
    recoverPending = true
  ): Promise<Omit<ModelConnectionOverview, 'providers' | 'missingBuiltIns'>> {
    let state = await journal.read()
    if (recoverPending && (state.pending || state.retired?.length)) {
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
                fileIdentityKey(await canonicalNativePath(active.path)) === fileIdentityKey(path)
              ) {
                connectionIssues[agent] = 'credential'
              }
            }
          } else if (!(await managedCredentialMatches(credential).catch(() => false))) {
            // Native fields are known: a missing or unreadable key must not hide Disconnect.
            connectionIssues[agent] = 'credential'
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
          .flatMap(({ summary }) =>
            isOpenCodeModelConnectionAgent(summary.agent)
              ? (['opencode', 'opencode2'] as const)
              : [summary.agent]
          )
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
      const { path, version, protocols, readers, models, notices } = availability.target
      return {
        kind: 'ready',
        path: await canonicalNativePath(path),
        version,
        protocols: [...protocols],
        readers,
        notices,
        ...(models ? { models: [...models] } : {})
      }
    },
    async preview(input: ModelConnectionPreviewInput): Promise<ModelConnectionPreview> {
      const plan = await resolvePlan(input)
      const {
        credentialId,
        pending,
        entry,
        routeSnapshots,
        notices,
        runtimeRevision,
        operationVersion
      } = plan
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
        reviewed: {
          credentialId,
          pending,
          entry,
          routeSnapshots,
          notices,
          runtimeRevision,
          operationVersion
        },
        expires: now + 300_000
      })
      return {
        token,
        action: input.action,
        path: pending.path,
        version: operationVersion,
        readers: entry.readers,
        fields: pending.after.map(({ path }) => path.join('.')),
        credential: publicCredential(entry.credential),
        selection: entry.summary,
        notices,
        diffs: nativeConnectionDiffs(
          pending.path,
          plan.config.text,
          plan.contents,
          (await journal.read()).connections.find((item) =>
            connectionOwnerAtPath(item.summary, input.agent, pending.path)
          ),
          pending.next
        )
      }
    },
    async commit({ token }: ModelConnectionCommitInput): Promise<null> {
      const preview = previews.get(token)
      previews.delete(token)
      if (!preview || preview.expires <= Date.now()) {
        throw new ModelConnectionFailure('stale-preview')
      }
      const { agent } = preview.input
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
          !isDeepStrictEqual(preview.reviewed.routeSnapshots, plan.routeSnapshots) ||
          !isDeepStrictEqual(preview.reviewed.notices, plan.notices) ||
          preview.reviewed.runtimeRevision !== plan.runtimeRevision ||
          preview.reviewed.operationVersion !== plan.operationVersion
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
            async () => {
              if (
                plan.pending.next &&
                !(await verifyProvider(
                  plan.entry.summary.providerId,
                  plan.entry.summary.appliedRevision,
                  plan.key
                ))
              ) {
                throw new ModelConnectionFailure('stale-preview', { path: pending.path })
              }
              if (plan.routeSnapshots && !(await dshInputsStillCurrent(plan.routeSnapshots))) {
                throw new ModelConnectionFailure('stale-preview', { path: pending.path })
              }
            }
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

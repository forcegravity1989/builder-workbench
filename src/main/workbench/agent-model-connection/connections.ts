import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  CLAUDE_CLASSIFIER_MIN,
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
import { createConnectionJournal, type ConnectionJournal } from './connection-journal'
import { createConnectionReview, planDiffs } from './connection-review'
import { readCopilotRegistry } from './copilot-connection-plan'
import { matchesCopilotRegistry } from './copilot-registry'
import { assertUnowned, planConnection } from './connection-plan'
import { dshInputsStillCurrent } from './dsh-model-route'
import { hasReachedAppVersion } from '../../../shared/app-lifecycle/identity/app-version'
import {
  CLAUDE_AUTO_MODE_MODEL_FIELD,
  CLAUDE_AUTO_MODE_SERVER_FIELD,
  isOrderedClaudeEnvField
} from './claude-env'
import {
  canonicalNativePath,
  captureChanges,
  changedFields,
  MAX_NATIVE_CONFIG_BYTES,
  renderConfig
} from './native-config'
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

function reviewedEntry({ summary, credential, fields, version, readers, registry }: Plan['entry']) {
  return { summary, credential, fields, version, readers, registry }
}

async function registryMatches(registry: NonNullable<Plan['entry']['registry']>): Promise<boolean> {
  return matchesCopilotRegistry(await readCopilotRegistry(registry.path), registry.registration)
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
  const review = createConnectionReview({ file, journal, resolveNativeTarget, getProvider })
  const inspectedTargets = new Map<ModelConnectionAgent, string>()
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
          if (changed.length || (entry.registry && !(await registryMatches(entry.registry)))) {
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

  async function publish(
    state: ConnectionJournal,
    plan: Pick<
      Plan,
      'pending' | 'entry' | 'routeSnapshots' | 'config' | 'contents' | 'key' | 'registry'
    >,
    verifyProviderRevision = true
  ): Promise<void> {
    const { pending, entry, routeSnapshots } = plan
    try {
      await publishNativeConnection(
        journal,
        state,
        pending,
        plan.config,
        plan.contents,
        plan.key,
        async () => {
          if (
            verifyProviderRevision &&
            pending.next &&
            !(await verifyProvider(
              entry.summary.providerId,
              entry.summary.appliedRevision,
              plan.key
            ))
          ) {
            throw new ModelConnectionFailure('stale-preview', { path: pending.path })
          }
          if (routeSnapshots && !(await dshInputsStillCurrent(routeSnapshots))) {
            throw new ModelConnectionFailure('stale-preview', { path: pending.path })
          }
        },
        plan.registry
      )
      review.clear()
    } catch (error) {
      const current = await journal.read().catch(() => null)
      if (current?.pending) {
        await recoverConnection(journal, current).catch(() => undefined)
      }
      throw error
    }
  }

  async function updateSavedClaude(state: ConnectionJournal, entry: Plan['entry']): Promise<void> {
    const { path, mappings } = entry.summary
    const classifier = mappings?.classifier
    const ordered = entry.fields.filter(
      ({ path }) =>
        isOrderedClaudeEnvField(path) ||
        isDeepStrictEqual(path, ['env', 'ANTHROPIC_DEFAULT_FABLE_MODEL'])
    )
    const ownsEnv = (key: string) => ordered.find(({ path }) => path[1] === key)
    const addServer =
      classifier !== undefined &&
      classifier !== '$auto' &&
      classifier === ownsEnv(CLAUDE_AUTO_MODE_MODEL_FIELD)?.after &&
      !ownsEnv(CLAUDE_AUTO_MODE_SERVER_FIELD)
    const config = await readNativeConfig(path, 'claude')
    const server = addServer ? [{ path: ['env', CLAUDE_AUTO_MODE_SERVER_FIELD], value: '0' }] : []
    assertUnowned(state, entry.summary, server)
    const added = captureChanges(config, server, entry.fields, entry.missingParents)
    const updates = [...ordered.map(({ path, after }) => ({ path, value: after })), ...server]
    const contents = renderConfig(config, updates, [], false, updates)
    if (!addServer && contents === config.text) {
      return
    }
    const fields = entry.fields.map(({ path, after }) => ({ path, value: after }))
    const changes = changedFields(config, fields)
    const target = await resolveNativeTarget('claude')
    if (
      changes.length ||
      state.pending ||
      target.kind !== 'ready' ||
      fileIdentityKey(await canonicalNativePath(target.target.path)) !== fileIdentityKey(path) ||
      !(await managedCredentialMatches(entry.credential))
    ) {
      throw new ModelConnectionFailure('conflict', { path, fields: changes })
    }
    if (addServer && !hasReachedAppVersion(target.target.version, CLAUDE_CLASSIFIER_MIN)) {
      throw new ModelConnectionFailure('unavailable')
    }
    if (contents !== null && Buffer.byteLength(contents) > MAX_NATIVE_CONFIG_BYTES) {
      throw new ModelConnectionFailure('unknown', { path })
    }
    const next = {
      ...entry,
      fields: [...entry.fields, ...added.fields],
      missingParents: added.missingParents
    }
    await publish(
      state,
      {
        entry: next,
        config,
        contents,
        key: undefined,
        routeSnapshots: undefined,
        registry: undefined,
        pending: {
          agent: 'claude',
          path,
          next,
          before: [...fields, ...added.fields.map(({ path, before }) => ({ path, value: before }))],
          after: [...fields, ...server],
          ...(contents !== config.text && { configStage: `${path}.monica-${randomUUID()}.staged` })
        }
      },
      false
    )
  }

  return {
    list,
    recover,
    transaction,
    assertProviderUnused,
    async migrateLegacyClaude(): Promise<void> {
      await recover()
      const needsMigration = ({ summary }: Plan['entry']) =>
        summary.agent === 'claude' &&
        (summary.models === undefined || summary.mappings?.classifier === undefined)
      if (!(await journal.read()).connections.some(({ summary }) => summary.agent === 'claude')) {
        return
      }
      await transaction(async () => {
        const state = await journal.read()
        const entries = state.connections.filter(({ summary }) => summary.agent === 'claude')
        if (entries.length > 1) {
          throw new ModelConnectionFailure('conflict')
        }
        const old = entries[0]
        if (!old) {
          return
        }
        if (!needsMigration(old)) {
          return updateSavedClaude(state, old)
        }
        const target = await resolveNativeTarget('claude')
        if (
          target.kind !== 'ready' ||
          !hasReachedAppVersion(target.target.version, CLAUDE_CLASSIFIER_MIN)
        ) {
          throw new ModelConnectionFailure('unavailable')
        }
        const { providerId, endpointId, model, mappings, models } = old.summary
        const plan = await planConnection(
          state,
          {
            agent: 'claude',
            action: 'apply',
            automatic: true,
            selection: { providerId, endpointId, model, mappings, models }
          },
          async () => target,
          getProvider
        )
        await publish(state, plan)
      })
    },
    invalidateReviews: review.clear,
    review: review.review,
    async inspect(
      agent: ModelConnectionAgent,
      refresh = false
    ): Promise<ModelConnectionInspection> {
      if (refresh) {
        review.clear()
      }
      const availability = await resolveNativeTarget(agent)
      const stamp =
        availability.kind === 'ready'
          ? JSON.stringify([
              availability.target.path,
              availability.target.version,
              availability.target.runtimeRevision
            ])
          : availability.reason
      const previous = inspectedTargets.get(agent)
      if (previous !== undefined && previous !== stamp) {
        review.clear()
      }
      inspectedTargets.set(agent, stamp)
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
        diffs: planDiffs(
          plan,
          (await journal.read()).connections.find((item) =>
            connectionOwnerAtPath(item.summary, input.agent, pending.path)
          )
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
        await publish(state, plan)
        return null
      })
    }
  }
}

import { dirname, join } from 'node:path'
import type {
  ModelConnectionAgent,
  ModelConnectionDiff,
  ModelConnectionReviewed,
  ModelConnectionReviewInput,
  ProviderSummary
} from '../../../shared/workbench/agent-model-connection'
import { nativeConnectionDiffs } from './connection-diff'
import { connectionOwnerAtPath } from './connection-owner'
import { planConnection } from './connection-plan'
import { readCopilotRegistry } from './copilot-connection-plan'
import { copilotRegistryPath, planCopilotRegistry } from './copilot-registry'
import { dshProfileLocations } from './dsh-model-route'
import { canonicalNativePath, changedFields, renderConfig } from './native-config'
import type { NativeAvailability } from './native-target'
import { ModelConnectionFailure, readNativeConfig, type JournalStore } from './native-transaction'
import { createReviewRevisions, reviewFileStamp } from './review-revisions'

type Plan = Awaited<ReturnType<typeof planConnection>>

export function planDiffs(plan: Plan, previous?: Plan['entry']): ModelConnectionDiff[] {
  const { pending, config, contents, registry } = plan
  const diffs = nativeConnectionDiffs(pending.path, config.text, contents, previous, pending.next)
  if (registry && registry.before !== registry.after) {
    diffs.push(
      ...nativeConnectionDiffs(
        registry.path,
        registry.before,
        registry.after,
        previous,
        pending.next
      )
    )
  }
  return diffs
}

async function savedDiffs(entry: Plan['entry']): Promise<ModelConnectionDiff[]> {
  const { path, agent } = entry.summary
  const config = await readNativeConfig(path, agent)
  const changes = changedFields(
    config,
    entry.fields.map(({ path, after }) => ({ path, value: after }))
  )
  if (changes.length) {
    throw new ModelConnectionFailure('conflict', { path, fields: changes })
  }
  const before = renderConfig(
    config,
    entry.fields.map(({ path, before }) => ({ path, value: before })),
    entry.missingParents,
    entry.createdConfig
  )
  const diffs =
    before === config.text ? [] : nativeConnectionDiffs(path, before, config.text, undefined, entry)
  if (entry.registry) {
    const registry = entry.registry
    const live = await readCopilotRegistry(registry.path)
    try {
      const baseline = planCopilotRegistry(registry.path, live, null, registry).after
      diffs.push(...nativeConnectionDiffs(registry.path, baseline, live, undefined, entry))
    } catch {
      throw new ModelConnectionFailure('conflict', { path: registry.path })
    }
  }
  return diffs
}

export function createConnectionReview({
  file,
  journal,
  resolveNativeTarget,
  getProvider
}: {
  file: string
  journal: JournalStore
  resolveNativeTarget(agent: ModelConnectionAgent): Promise<NativeAvailability>
  getProvider(id: string): Promise<(ProviderSummary & { key: string | null }) | null>
}) {
  const revisions = createReviewRevisions()
  return {
    clear: revisions.clear,
    async review(input: ModelConnectionReviewInput): Promise<ModelConnectionReviewed> {
      const { agent, selection, revision } = input
      if (revision && (await revisions.matches(input))) {
        return { revision }
      }
      const availability = await resolveNativeTarget(agent)
      if (availability.kind !== 'ready') {
        throw new ModelConnectionFailure('unavailable', { reason: availability.reason })
      }
      const { target } = availability
      const path = await canonicalNativePath(target.path)
      const paths = new Set([target.path, path, file])
      if (agent === 'copilot') {
        paths.add(copilotRegistryPath(path))
      }
      if (selection) {
        paths.add(join(dirname(file), 'providers.json'))
        for (const source of target.inputs ?? []) {
          paths.add(source.path)
        }
        if (agent === 'dsh') {
          const { homePatch, legacySettings, credentials, preference } = dshProfileLocations(path)
          for (const source of [homePatch, legacySettings, credentials, preference]) {
            paths.add(source)
          }
        }
      }
      const inputs = [...paths]
      const generation = revisions.generation()
      const stamp = await reviewFileStamp(inputs)
      const state = await journal.read()
      if (state.pending) {
        throw new ModelConnectionFailure('unknown', { path })
      }
      const entry = state.connections.find(({ summary }) =>
        connectionOwnerAtPath(summary, agent, path)
      )
      let diffs: ModelConnectionDiff[]
      if (entry) {
        diffs = await savedDiffs(entry)
      } else if (selection) {
        const plan = await planConnection(
          state,
          { agent, action: 'apply', selection },
          async () => availability,
          getProvider
        )
        diffs =
          plan.contents === plan.config.text &&
          (!plan.registry || plan.registry.before === plan.registry.after)
            ? []
            : planDiffs(plan)
      } else {
        throw new ModelConnectionFailure('not-found')
      }
      if (stamp !== (await reviewFileStamp(inputs)) || generation !== revisions.generation()) {
        throw new ModelConnectionFailure('stale-preview', { path })
      }
      return { revision: revisions.remember(input, inputs, stamp), diffs }
    }
  }
}

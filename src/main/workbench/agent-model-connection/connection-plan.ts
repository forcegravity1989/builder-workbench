import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  CLAUDE_OPTIONAL_MODELS,
  claudeModelMappingKeys,
  connectionModelListRoles,
  enabledConnectionModels,
  isOpenCodeModelConnectionAgent,
  resolveConnectionModel,
  supportsConnectionModelList,
  type ModelConnectionMappings,
  type ModelConnectionPreviewInput,
  type ModelConnectionSummary,
  type ProviderSummary
} from '../../../shared/workbench/agent-model-connection'
import { fileIdentityKey } from '../../filesystem/file-identity-key'
import { CLAUDE_CONNECTION_CREDENTIAL_FIELDS } from './claude'
import type { AppliedConnection, ConnectionJournal } from './connection-journal'
import { planCopilotConnection } from './copilot-connection-plan'
import { copilotRegistration, copilotRegistryPath } from './copilot-registry'
import { registryPublication } from './copilot-registry-publication'
import { readDshCredentialRef } from './dsh-credential-file'
import { dshProfileLocations, inspectDshModelRoute } from './dsh-model-route'
import { parseDshProfileConfig } from './dsh-profile-config'
import {
  canonicalNativePath,
  captureChanges,
  changedFields,
  credentialDigest,
  MAX_NATIVE_CONFIG_BYTES,
  readField,
  renderConfig
} from './native-config'
import { managedCredentialMatches } from './native-credential-state'
import type { NativeAvailability, NativeField } from './native-target'
import { connectionOwnerAtPath, sameConnectionOwner } from './connection-owner'
import { ModelConnectionFailure, readNativeConfig } from './native-transaction'

type ProviderWithKey = ProviderSummary & { key: string | null }
type Pending = NonNullable<ConnectionJournal['pending']>

function touches(left: string[], right: string[]): boolean {
  return left
    .slice(0, Math.min(left.length, right.length))
    .every((key, index) => key === right[index])
}

export function assertUnowned(
  state: ConnectionJournal,
  summary: ModelConnectionSummary,
  patches: NativeField[]
): void {
  const { agent, path } = summary
  for (const other of state.connections) {
    if (
      sameConnectionOwner(other.summary.agent, agent) ||
      fileIdentityKey(other.summary.path) !== fileIdentityKey(path)
    ) {
      continue
    }
    const shared = patches.filter((patch) =>
      other.fields.some((field) => touches(field.path, patch.path))
    )
    if (shared.length) {
      throw new ModelConnectionFailure('in-use', {
        path,
        agents: [other.summary.agent],
        fields: shared.map((patch) => patch.path.join('.'))
      })
    }
  }
}

async function buildNextConnection(
  state: ConnectionJournal,
  input: Extract<ModelConnectionPreviewInput, { action: 'apply' }>,
  credentialId: string,
  previous: AppliedConnection | undefined,
  resolveTarget: () => Promise<NativeAvailability>,
  getProvider: (id: string) => Promise<ProviderWithKey | null>
) {
  const { agent, selection } = input
  const availability = await resolveTarget()
  if (availability.kind !== 'ready') {
    throw new ModelConnectionFailure('unavailable', { reason: availability.reason })
  }
  const { target } = availability
  const path = await canonicalNativePath(target.path)
  if (previous && fileIdentityKey(previous.summary.path) !== fileIdentityKey(path)) {
    throw new ModelConnectionFailure('conflict', { path: previous.summary.path })
  }
  const provider = await getProvider(selection.providerId)
  const endpoint = provider?.endpoints.find(({ id }) => id === selection.endpointId)
  if (
    !provider ||
    !endpoint ||
    !target.protocols.includes(endpoint.protocol) ||
    (target.models && !target.models.includes(selection.model))
  ) {
    throw new ModelConnectionFailure('incompatible')
  }
  const allowedMappings: (keyof ModelConnectionMappings)[] =
    agent === 'claude'
      ? claudeModelMappingKeys(target.version)
      : isOpenCodeModelConnectionAgent(agent)
        ? ['small']
        : []
  const automaticRoles: readonly string[] = CLAUDE_OPTIONAL_MODELS
  const enabled = new Set(enabledConnectionModels(provider, endpoint, agent))
  if (
    !enabled.has(selection.model) ||
    Object.entries(selection.mappings ?? {}).some(
      ([field, model]) =>
        !allowedMappings.some((allowed) => allowed === field) ||
        (model === '$auto'
          ? !automaticRoles.includes(field)
          : model === '$default'
            ? automaticRoles.includes(field)
            : !enabled.has(model))
    )
  ) {
    throw new ModelConnectionFailure('incompatible')
  }
  const mappings =
    agent === 'claude'
      ? Object.fromEntries(
          allowedMappings.map((field) => [
            field,
            selection.mappings?.[field] ?? (automaticRoles.includes(field) ? '$auto' : '$default')
          ])
        )
      : selection.mappings
  const hasList = supportsConnectionModelList(agent, target.version)
  const savedModels =
    previous?.summary.providerId === selection.providerId &&
    previous.summary.endpointId === selection.endpointId
      ? previous.summary.models
      : undefined
  const models = hasList
    ? [
        ...new Set([
          ...(selection.models ?? savedModels ?? enabled),
          selection.model,
          ...connectionModelListRoles(agent)
            .map((role) => resolveConnectionModel(mappings?.[role], selection.model))
            .filter((id) => id !== undefined)
        ])
      ]
    : undefined
  if ((!hasList && selection.models) || models?.some((model) => !enabled.has(model))) {
    throw new ModelConnectionFailure('incompatible')
  }
  const summary: ModelConnectionSummary = {
    ...selection,
    mappings,
    models,
    agent,
    path,
    providerName: provider.name,
    appliedRevision: provider.revision,
    managesKey: provider.key !== null,
    protocol: endpoint.protocol,
    baseUrl: endpoint.baseUrl
  }
  if (isOpenCodeModelConnectionAgent(agent)) {
    assertUnowned(state, summary, [{ path: ['model'], value: selection.model }])
  }
  const registryPath = agent === 'copilot' ? copilotRegistryPath(path) : undefined
  if (agent === 'grok' && !provider.key) {
    throw new ModelConnectionFailure('missing-key', { path })
  }
  const previousName = previous?.registry?.registration.provider.name
  const previousRegistration = previousName
    ? copilotRegistration({ ...summary, nativeNamespace: previousName }, provider.key)
    : null
  const reuseRegistration =
    previousRegistration &&
    isDeepStrictEqual(previousRegistration, previous?.registry?.registration)
  const nativeSelection = {
    ...summary,
    nativeNamespace: reuseRegistration && previousName ? previousName : `monica-${credentialId}`
  }
  const registration =
    agent === 'copilot' ? copilotRegistration(nativeSelection, provider.key) : null
  let credential: AppliedConnection['credential']
  if (provider.key === null) {
    credential = { kind: 'unmanaged' }
  } else if (target.credential.kind === 'settings') {
    credential = {
      kind: 'settings',
      path,
      digest: credentialDigest(provider.key),
      fields: [...CLAUDE_CONNECTION_CREDENTIAL_FIELDS]
    }
  } else if (target.credential.kind === 'managed') {
    const nativePath = join(dirname(path), 'monica-model-credentials', `${credentialId}.key`)
    if (fileIdentityKey(await canonicalNativePath(nativePath)) !== fileIdentityKey(nativePath)) {
      throw new ModelConnectionFailure('credential-unverified', { path: nativePath })
    }
    credential = { kind: 'managed', path: nativePath, digest: credentialDigest(provider.key) }
  } else if (target.credential.kind === 'dsh-ref') {
    if (
      agent !== 'dsh' ||
      fileIdentityKey(target.credential.path) !==
        fileIdentityKey(dshProfileLocations(path).credentials)
    ) {
      throw new ModelConnectionFailure('credential-unverified', { path })
    }
    const ref = `MONICA_MODEL_${credentialId.replaceAll('-', '').toUpperCase()}`
    const refAvailable = await readDshCredentialRef(target.credential.path, ref).then(
      (value) => value === null,
      () => false
    )
    if (!refAvailable) {
      throw new ModelConnectionFailure('credential-unverified', { path: target.credential.path })
    }
    credential = {
      kind: 'dsh-ref',
      path: target.credential.path,
      ref,
      digest: credentialDigest(provider.key)
    }
  } else if (
    target.credential.kind === 'inline-byok' &&
    (agent === 'copilot' || agent === 'grok')
  ) {
    credential = {
      kind: 'inline-byok',
      format: agent,
      path: registryPath ?? path,
      digest: credentialDigest(provider.key),
      names: registration ? [registration.provider.name] : []
    }
  } else {
    throw new ModelConnectionFailure('incompatible')
  }
  const patches = target.patches(
    nativeSelection,
    credential.kind === 'settings' || credential.kind === 'inline-byok'
      ? provider.key
      : credential.kind === 'dsh-ref'
        ? credential.ref
        : credential.kind === 'managed'
          ? credential.path
          : null,
    previous?.summary
  )
  if (!patches?.length || (registryPath && !registration)) {
    throw new ModelConnectionFailure('incompatible')
  }
  if (credential.kind === 'inline-byok' && credential.format === 'grok') {
    credential.names = patches.filter(({ path }) => path[0] === 'model').map(({ path }) => path[1])
    if (!credential.names.length) {
      throw new ModelConnectionFailure('incompatible')
    }
  }
  assertUnowned(state, summary, patches)
  return { summary, target, credential, patches, registration, key: provider.key ?? undefined }
}

export async function planConnection(
  state: ConnectionJournal,
  input: ModelConnectionPreviewInput,
  resolveTarget: () => Promise<NativeAvailability>,
  getProvider: (id: string) => Promise<ProviderWithKey | null>,
  credentialId = randomUUID()
) {
  if (state.pending) {
    throw new ModelConnectionFailure('unknown', { path: state.pending.path })
  }
  let availability: NativeAvailability | undefined
  if (isOpenCodeModelConnectionAgent(input.agent)) {
    availability = await resolveTarget()
    if (availability.kind !== 'ready') {
      throw new ModelConnectionFailure('unavailable', { reason: availability.reason })
    }
  }
  const targetPath =
    availability?.kind === 'ready' ? await canonicalNativePath(availability.target.path) : undefined
  const matches = state.connections.filter(({ summary }) =>
    targetPath
      ? connectionOwnerAtPath(summary, input.agent, targetPath)
      : summary.agent === input.agent
  )
  if (matches.length > 1) {
    throw new ModelConnectionFailure('conflict', { path: targetPath })
  }
  const previous = matches[0]
  if (input.action === 'disconnect' && !previous) {
    throw new ModelConnectionFailure('not-found')
  }
  const previousConfig = previous
    ? await readNativeConfig(previous.summary.path, input.agent)
    : null
  const owned = previous?.fields ?? []
  if (previousConfig && previous) {
    const conflicts = changedFields(
      previousConfig,
      owned.map(({ path, after }) => ({ path, value: after }))
    )
    if (conflicts.length) {
      throw new ModelConnectionFailure('conflict', {
        path: previous.summary.path,
        fields: conflicts
      })
    }
  }
  const current =
    input.action === 'apply'
      ? await buildNextConnection(state, input, credentialId, previous, resolveTarget, getProvider)
      : null
  const path = (current?.summary ?? previous!.summary).path
  let nativeInputs = current?.target.inputs
  let notices = current?.target.notices ?? []
  let runtimeRevision = current?.target.runtimeRevision
  let operationVersion = current?.target.version ?? previous?.version ?? ''
  if (!current) {
    const availability = await resolveTarget()
    if (availability.kind !== 'ready') {
      throw new ModelConnectionFailure('unavailable', { reason: availability.reason })
    }
    if (
      fileIdentityKey(await canonicalNativePath(availability.target.path)) !== fileIdentityKey(path)
    ) {
      throw new ModelConnectionFailure('conflict', { path })
    }
    nativeInputs = availability.target.inputs
    notices = availability.target.notices ?? []
    runtimeRevision = availability.target.runtimeRevision
    operationVersion = availability.target.version
  }
  if (
    current &&
    previous &&
    input.action === 'apply' &&
    input.automatic &&
    (current.credential.kind === 'unmanaged') !== (previous.credential.kind === 'unmanaged')
  ) {
    throw new ModelConnectionFailure('stale-preview', { path })
  }
  const config = previousConfig ?? (await readNativeConfig(path, input.agent))
  if (input.agent === 'claude' && config.kind === 'jsonc') {
    const sources = [
      ['apiKeyHelper'],
      ['forceLoginMethod'],
      ['modelOverrides'],
      ['availableModels'],
      ['env', 'ANTHROPIC_AUTH_TOKEN'],
      ['env', 'CLAUDE_CODE_OAUTH_TOKEN'],
      ['env', 'CLAUDE_CONFIG_DIR'],
      ['env', 'CLAUDE_CODE_USE_BEDROCK'],
      ['env', 'CLAUDE_CODE_USE_VERTEX']
    ].filter((field) => readField(config, field) !== undefined)
    notices = [
      ...notices,
      ...sources.map((field) => ({
        kind: 'runtime' as const,
        source: `${path} · ${field.join('.')}`,
        message:
          '此原生认证、模型或账户设置仍被保留，可能影响会话。保存不证明所选凭据与模型已生效。'
      }))
    ]
    runtimeRevision = credentialDigest(
      JSON.stringify([runtimeRevision, sources.map((field) => readField(config, field))])
    )
  }
  if (current && previous && !(await managedCredentialMatches(previous.credential))) {
    throw new ModelConnectionFailure('credential-unverified', { path })
  }
  if (config.kind === 'dsh-profile' && current) {
    const managedRouteChanged =
      previous &&
      current.patches.some(
        (patch) =>
          patch.path[0] !== 'llm-pi-ai' &&
          !owned.some((existing) => touches(existing.path, patch.path))
      )
    if (managedRouteChanged) {
      throw new ModelConnectionFailure('conflict', { path })
    }
    const conflicts = current.patches.filter(
      (field) =>
        field.path[0] === 'llm-pi-ai' &&
        readField(config, field.path) !== undefined &&
        !owned.some((existing) => touches(existing.path, field.path))
    )
    if (conflicts.length) {
      throw new ModelConnectionFailure('conflict', {
        path,
        fields: conflicts.map((field) => field.path.join('.'))
      })
    }
  }
  if (config.kind === 'grok-toml' && current) {
    const conflicts = current.patches.filter(
      ({ path }) =>
        path[0] === 'model' &&
        readField(config, path) !== undefined &&
        !owned.some((existing) => touches(existing.path, path))
    )
    if (conflicts.length) {
      throw new ModelConnectionFailure('conflict', {
        path,
        fields: conflicts.map((field) => field.path.join('.'))
      })
    }
  }
  const { registry, appliedRegistry } =
    input.agent === 'copilot'
      ? await planCopilotConnection(path, current?.registration ?? null, previous)
      : {}
  const captured = captureChanges(
    config,
    current?.patches ?? [],
    owned,
    previous?.missingParents ?? []
  )
  const dropped = owned.filter(
    (field) => !captured.fields.some((entry) => touches(field.path, entry.path))
  )
  const after = [
    ...dropped.map(({ path, before }) => ({ path, value: before })),
    ...captured.fields.map(({ path, after }) => ({ path, value: after }))
  ]
  const next: AppliedConnection | null = current
    ? {
        summary: current.summary,
        version: current.target.version,
        readers: current.target.readers,
        credential: current.credential,
        ...captured,
        createdConfig: previous?.createdConfig ?? config.text === null,
        ...(appliedRegistry && { registry: appliedRegistry })
      }
    : null
  const pending: Pending = {
    agent: input.agent,
    path,
    before: after.map(({ path }) => ({ path, value: readField(config, path) })),
    after,
    next,
    ...(registry && { registry: registryPublication(registry, credentialId) })
  }
  const contents = renderConfig(
    config,
    after,
    captured.missingParents,
    !current && previous?.createdConfig === true,
    current?.summary.agent === 'claude'
      ? captured.fields.map(({ path, after }) => ({ path, value: after }))
      : undefined
  )
  if (contents !== null && Buffer.byteLength(contents) > MAX_NATIVE_CONFIG_BYTES) {
    throw new ModelConnectionFailure('unknown', { path })
  }
  if (contents === null && config.text !== null) {
    pending.removesConfig = true
  } else if (contents !== null && contents !== config.text) {
    pending.configStage = `${path}.monica-${credentialId}.staged`
  }
  const routeInspection =
    config.kind === 'dsh-profile'
      ? await inspectDshModelRoute({
          path,
          before: config,
          after: parseDshProfileConfig(contents),
          applied: current?.summary ?? null,
          previousUnmanaged:
            previous?.credential.kind === 'unmanaged' ? previous.summary : undefined
        })
      : null
  if (routeInspection && routeInspection.kind !== 'ready') {
    throw new ModelConnectionFailure(`dsh-selection-${routeInspection.kind}`, {
      path: routeInspection.path
    })
  }
  return {
    config,
    contents,
    credentialId,
    pending,
    entry: next ?? previous!,
    key: current?.key,
    registry,
    runtimeRevision,
    operationVersion,
    notices: [
      ...notices,
      ...(routeInspection?.kind === 'ready' && routeInspection.overridden
        ? [
            {
              kind: 'runtime' as const,
              source: routeInspection.overridden,
              message: '/model 保存的模型仍优先生效。本次只保存默认值，不修改原生选择。'
            }
          ]
        : [])
    ],
    routeSnapshots: routeInspection
      ? [...routeInspection.snapshots, ...(nativeInputs ?? [])]
      : undefined
  }
}

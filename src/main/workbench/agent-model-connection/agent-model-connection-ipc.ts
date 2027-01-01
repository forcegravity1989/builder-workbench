import { app, ipcMain, session, type WebContents } from 'electron'
import { readW3StatusForAccountLink } from '../../ipc/w3-account-ipc'
import { ensureActiveOrcaProfile } from '../../orca-profiles/profile-index-store'
import { join } from 'node:path'
import { z, type ZodType } from 'zod'
import {
  BuiltInProviderSaveSchema,
  ModelConnectionAgentSchema,
  ModelConnectionCommitSchema,
  ModelConnectionPreviewInputSchema,
  ModelConnectionReviewSchema,
  ProviderDeleteSchema,
  ProviderProbeSchema,
  ProviderRevisionSchema,
  ProviderSaveSchema,
  type ModelConnectionResult
} from '../../../shared/workbench/agent-model-connection'
import { isAppWindowTopFrame } from '../../ipc/renderer-requests/main-renderer-sender-trust'
import type { Store } from '../../persistence/loading-store/store'
import { mainWindowWebContents } from '../../window/app-window-registry'
import { createModelConnections } from './connections'
import {
  builtInProviderNames,
  createBuiltInClaudeUpstreamQuotaResolver,
  createBuiltInProviders
} from './built-in-providers'
import { createProviderIconLoader } from './provider-icon-loader'
import { ProviderIconRequestSchema } from '../../../shared/workbench/provider-icon'
import { createProviderImports } from './provider-import'
import {
  ProviderImportCommitSchema,
  ProviderImportSourceSchema
} from '../../../shared/workbench/provider-import'
import { createAxodendronAccount } from './axodendron-account'
import { createAxodendronAutoSession } from './axodendron-auto-session'
import {
  isAxodendronAutoSignInSuppressed,
  setAxodendronAutoSignInSuppressed
} from './axodendron-auto-session-store'
import { createInternalAccountLink } from './internal-account-link'
import { ModelConnectionFailure } from './native-transaction'
import { createModelProviderStore, ProviderStoreError } from './provider-store'
import { probeModelProvider } from './provider-probe'
import { createProviderTestRuns } from './provider-test-runs'
import { resolveModelConnectionTarget } from './resolve-target'

function register<T, R>(
  action: string,
  schema: ZodType<T>,
  run: (input: T, mainWindow: boolean, sender: WebContents) => Promise<R>,
  scope: 'main' | 'full' = 'main'
): void {
  ipcMain.handle(
    `workbench:agent-model-connection:${action}`,
    async (event, raw: unknown): Promise<ModelConnectionResult<R>> => {
      if (!isAppWindowTopFrame(event, scope)) {
        return { ok: false, code: 'unavailable' }
      }
      const parsed = schema.safeParse(raw)
      if (!parsed.success) {
        return { ok: false, code: 'invalid-input' }
      }
      try {
        return {
          ok: true,
          value: await run(parsed.data, isAppWindowTopFrame(event, 'main'), event.sender)
        }
      } catch (error) {
        if (error instanceof ModelConnectionFailure) {
          return { ok: false, code: error.code, ...error.detail }
        }
        if (error instanceof ProviderStoreError) {
          return { ok: false, code: error.code }
        }
        return { ok: false, code: 'unknown' }
      }
    }
  )
}

export type ModelConnectionRateLimits = {
  setClaudeUpstreamQuotaResolver: (
    resolver: ReturnType<typeof createBuiltInClaudeUpstreamQuotaResolver> | null
  ) => void
  refresh: () => Promise<unknown>
}

export function registerAgentModelConnectionHandlers(
  store: Store,
  rateLimits: ModelConnectionRateLimits
) {
  register('dsh-tui', z.enum(['inspect', 'check', 'install', 'update']), async (action) =>
    (await import('./manage-dsh')).manageDsh(action, store.getSettings())
  )
  // The native config is shared by all profiles, so its ownership journal must be shared too.
  const root = join(app.getPath('home'), '.monica', 'agent-model-connection')
  const providers = createModelProviderStore(join(root, 'providers.json'))
  const imports = createProviderImports(app.getPath('home'), providers, builtInProviderNames)
  register('scan-provider-imports', z.boolean().optional(), (refresh) => imports.scan(refresh))
  register('preview-provider-import', ProviderImportSourceSchema, (source, _main, sender) =>
    imports.preview(source, sender.id)
  )
  register('commit-provider-import', ProviderImportCommitSchema, (input, _main, sender) =>
    connections.transaction(() => imports.commit(input, sender.id))
  )
  let invalidateProviderKeys: (() => void) | undefined
  const profileId = () => ensureActiveOrcaProfile().profile.id
  const axodendron = createAxodendronAccount(
    () => invalidateProviderKeys?.(),
    (status) => {
      if (status.kind === 'signed-in') {
        autoSession.confirm()
        void rateLimits.refresh().catch(() => undefined)
      }
      mainWindowWebContents()?.send(
        'workbench:agent-model-connection:axodendron-status-changed',
        status
      )
    }
  )
  const builtIns = createBuiltInProviders(axodendron, providers, (id) => {
    connections.invalidateReviews()
    mainWindowWebContents()?.send('workbench:agent-model-connection:provider-keys-changed', id)
  })
  const invalidateProviderReview = () => connections.invalidateReviews()
  invalidateProviderKeys = () => {
    invalidateProviderReview()
    builtIns.invalidate()
    if (axodendron.snapshot().kind === 'signed-in') {
      void builtIns.warm(true).catch(() => undefined)
    }
  }
  rateLimits.setClaudeUpstreamQuotaResolver(createBuiltInClaudeUpstreamQuotaResolver(axodendron))
  const connections = createModelConnections({
    file: join(root, 'connections.json'),
    resolveNativeTarget: (agent) => resolveModelConnectionTarget(store, agent),
    getProvider: (id) => (builtIns.has(id) ? builtIns.read(id) : providers.read(id)),
    verifyProvider: builtIns.verify
  })
  const startupMigration = connections.migrateLegacyClaude().then(
    () => false,
    () => true
  )
  register(
    'list',
    z.enum(['providers', 'refresh-providers']).optional(),
    async (scope, mainWindow) => {
      const custom = await (scope === 'providers' ? providers.listPrepared() : providers.list())
      const startupMigrationFailed = await startupMigration
      const [active, builtIn] = await Promise.all([
        connections.list(mainWindow),
        builtIns.list(mainWindow, mainWindow && scope !== undefined, custom.length > 0)
      ])
      return {
        ...active,
        ...builtIn,
        providers: [...builtIn.providers, ...custom],
        ...(startupMigrationFailed ? { startupMigrationFailed: true } : {})
      }
    },
    'full'
  )
  const internalAccountLink = createInternalAccountLink(axodendron, (status) =>
    mainWindowWebContents()?.send(
      'workbench:agent-model-connection:internal-account-link-changed',
      status
    )
  )
  const autoSession = createAxodendronAutoSession({
    profileId,
    isSuppressed: isAxodendronAutoSignInSuppressed,
    setSuppressed: setAxodendronAutoSignInSuppressed,
    readW3: readW3StatusForAccountLink,
    readAxodendron: axodendron.status,
    bridge: (partition, background, signal, onStart) =>
      axodendron.signInWithW3(session.fromPartition(partition), signal, {
        background,
        onStage: onStart
      }),
    startupProgress: internalAccountLink.setStartupProgress,
    reportRollbackFailure: () => {
      axodendron.markUnconfirmed()
      internalAccountLink.reportRollbackFailure()
    }
  })
  register('axodendron-auto-start', z.undefined(), async () => {
    void autoSession.startOnce()
    return null
  })
  register('internal-account-link-status', z.undefined(), async () =>
    internalAccountLink.snapshot()
  )
  register('internal-account-identity-conflict', z.undefined(), async () => {
    if (axodendron.snapshot().kind !== 'signed-in') {
      return null
    }
    const owner = ensureActiveOrcaProfile().profile.id
    const w3 = await readW3StatusForAccountLink()
    if (w3.state !== 'signed-in' || ensureActiveOrcaProfile().profile.id !== owner) {
      return null
    }
    return axodendron.hasConfirmedIdentityConflict(session.fromPartition(w3.sessionPartition))
  })
  let authorizing: Promise<ReturnType<typeof internalAccountLink.snapshot>> | undefined
  let signingOut = false
  register('internal-account-link-start', z.undefined(), async () => {
    if (signingOut) {
      return 'cancelled'
    }
    authorizing ??= autoSession
      .withUserAction('axodendron-unconfirmed' as const, async (profile) => {
        if (signingOut) {
          return 'cancelled' as const
        }
        const result = await internalAccountLink.start()
        if (result === 'signed-in' && profileId() === profile) {
          autoSession.resume(profile)
          autoSession.confirm()
        }
        return result
      })
      .finally(() => {
        authorizing = undefined
      })
    return authorizing
  })
  register('internal-account-link-cancel', z.undefined(), async () => {
    autoSession.cancelStartup()
    internalAccountLink.cancel()
    return null
  })
  app.once('will-quit', () => {
    autoSession.dispose()
    internalAccountLink.cancel()
  })
  register('axodendron-open-web', z.undefined(), axodendron.openWeb)
  register('axodendron-status', z.undefined(), async () => axodendron.snapshot(), 'full')
  register('axodendron-refresh', z.undefined(), async () => {
    const result = await axodendron.status()
    if (result.kind === 'signed-in') {
      builtIns.invalidate()
      void builtIns.warm(true).catch(() => undefined)
    }
    void rateLimits.refresh().catch(() => undefined)
    return result
  })
  register('retry-provider-key', z.string().uuid(), async (id) => {
    await builtIns.retryKey(id)
    return null
  })
  register('add-built-in', z.string().uuid(), builtIns.add)
  register('save-built-in', BuiltInProviderSaveSchema, (input) =>
    connections.transaction(() => builtIns.save(input))
  )
  register('read-provider-key', ProviderRevisionSchema, async ({ id, expectedRevision }) => {
    if (builtIns.has(id)) {
      return builtIns.revealKey(id, expectedRevision)
    }
    const provider = await providers.read(id)
    if (!provider || provider.revision !== expectedRevision) {
      throw new ProviderStoreError('conflict')
    }
    return { key: provider.key ?? '', keyHint: provider.keyHint }
  })
  const loadProviderIcon = createProviderIconLoader(() => store.getSettings())
  register('load-provider-icon', ProviderIconRequestSchema, (input, _mainWindow, sender) =>
    loadProviderIcon(input, sender)
  )
  register('save', ProviderSaveSchema, (input) =>
    connections.transaction(() => providers.save(input))
  )
  register('remove-provider', ProviderDeleteSchema, (input) =>
    connections.transaction(async () => {
      await connections.assertProviderUnused(input.id)
      const remove = builtIns.has(input.id) ? builtIns.remove : providers.remove
      await remove(input.id, input.expectedRevision)
      return null
    })
  )
  const testRuns = createProviderTestRuns()
  register('start-provider-test', z.undefined(), async (_input, _mainWindow, sender) =>
    testRuns.start(sender)
  )
  register('stop-provider-test', z.string().uuid(), async (id, _mainWindow, sender) => {
    testRuns.stop(sender, id)
    return null
  })
  register('probe', ProviderProbeSchema, async (input, _mainWindow, sender) => {
    const signal = input.testRunId ? testRuns.signalFor(sender, input.testRunId) : undefined
    if (input.testRunId && !input.model) {
      throw new ModelConnectionFailure('invalid-input')
    }
    if (input.testRunId && !signal) {
      return { kind: 'cancelled' } as const
    }
    return input.providerId && builtIns.has(input.providerId)
      ? builtIns.probe(input, signal)
      : probeModelProvider(input, providers, signal)
  })
  register(
    'inspect',
    z.object({ agent: ModelConnectionAgentSchema, refresh: z.boolean().optional() }),
    ({ agent, refresh }) => connections.inspect(agent, refresh),
    'full'
  )
  register('preview', ModelConnectionPreviewInputSchema, connections.preview)
  register('review', ModelConnectionReviewSchema, connections.review)
  register('commit', ModelConnectionCommitSchema, connections.commit)
  void imports.scan()
  void providers.list().catch(() => undefined)
  void builtIns.warm().catch(() => undefined)

  return async function signOutTogether<T>(signOutW3: () => Promise<T>): Promise<T> {
    if (signingOut) {
      throw new Error('Sign-out in progress')
    }
    signingOut = true
    const owner = profileId()
    try {
      internalAccountLink.cancel()
      await authorizing
      if (owner !== profileId()) {
        throw new Error('Profile changed')
      }
      const result = await autoSession.signOut(() => connections.transaction(axodendron.signOut))
      if (result.kind !== 'signed-out' || owner !== profileId()) {
        throw new Error('Sign-out failed')
      }
      void rateLimits.refresh().catch(() => undefined)
      return await signOutW3()
    } finally {
      signingOut = false
    }
  }
}

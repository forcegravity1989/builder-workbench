import { app, ipcMain } from 'electron'
import { join } from 'node:path'
import { z, type ZodType } from 'zod'
import {
  BuiltInProviderSaveSchema,
  ModelConnectionAgentSchema,
  ModelConnectionCommitSchema,
  ModelConnectionPreviewInputSchema,
  ProviderDeleteSchema,
  ProviderProbeSchema,
  ProviderRevisionSchema,
  ProviderSaveSchema,
  type ModelConnectionResult
} from '../../../shared/workbench/agent-model-connection'
import { isAppWindowTopFrame } from '../../ipc/renderer-requests/main-renderer-sender-trust'
import type { Store } from '../../persistence/loading-store/store'
import { createModelConnections } from './connections'
import { createBuiltInProviders } from './built-in-providers'
import { createJianmuAccount } from './jianmu-account'
import { ModelConnectionFailure } from './native-transaction'
import { createModelProviderStore, maskProviderKey, ProviderStoreError } from './provider-store'
import { probeModelProvider } from './provider-probe'
import { resolveModelConnectionTarget } from './resolve-target'

function register<T, R>(
  action: string,
  schema: ZodType<T>,
  run: (input: T, mainWindow: boolean) => Promise<R>,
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
        return { ok: true, value: await run(parsed.data, isAppWindowTopFrame(event, 'main')) }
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

export function registerAgentModelConnectionHandlers(store: Store): void {
  // The native config is shared by all profiles, so its ownership journal must be shared too.
  const root = join(app.getPath('home'), '.monica', 'agent-model-connection')
  const providers = createModelProviderStore(join(root, 'providers.json'))
  const jianmu = createJianmuAccount()
  const builtIns = createBuiltInProviders(jianmu, providers)
  const connections = createModelConnections({
    file: join(root, 'connections.json'),
    resolveNativeTarget: (agent) => resolveModelConnectionTarget(store, agent),
    getProvider: (id) => (builtIns.has(id) ? builtIns.read(id) : providers.read(id)),
    verifyProvider: builtIns.verify
  })
  register(
    'list',
    z.undefined(),
    async (_input, mainWindow) => {
      const [active, builtIn, custom] = await Promise.all([
        connections.list(mainWindow),
        builtIns.list(mainWindow),
        providers.list()
      ])
      return { ...active, ...builtIn, providers: [...builtIn.providers, ...custom] }
    },
    'full'
  )
  register('jianmu-open-web', z.undefined(), jianmu.openWeb)
  register('jianmu-status', z.undefined(), jianmu.status, 'full')
  register('jianmu-sign-in', z.undefined(), jianmu.signIn)
  register('jianmu-cancel-sign-in', z.undefined(), async () => {
    jianmu.cancelSignIn()
    return null
  })
  register('jianmu-sign-out', z.undefined(), () =>
    connections.transaction(async () => {
      try {
        return await jianmu.signOut()
      } finally {
        builtIns.invalidate()
      }
    })
  )
  register('add-built-in', z.string().uuid(), builtIns.add)
  register('save-built-in', BuiltInProviderSaveSchema, (input) =>
    connections.transaction(() => builtIns.save(input))
  )
  register('read-provider-key', ProviderRevisionSchema, async ({ id, expectedRevision }) => {
    if (builtIns.has(id)) {
      const key = await builtIns.revealKey(id, expectedRevision)
      return { key, keyHint: maskProviderKey(key || null) }
    }
    const provider = await providers.read(id)
    if (!provider || provider.revision !== expectedRevision) {
      throw new ProviderStoreError('conflict')
    }
    return { key: provider.key ?? '', keyHint: maskProviderKey(provider.key) }
  })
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
  register('probe', ProviderProbeSchema, (input) =>
    input.providerId && builtIns.has(input.providerId)
      ? builtIns.probe(input)
      : probeModelProvider(input, providers)
  )
  register('inspect', ModelConnectionAgentSchema, connections.inspect, 'full')
  register('preview', ModelConnectionPreviewInputSchema, connections.preview)
  register('commit', ModelConnectionCommitSchema, connections.commit)
  void connections.recover().catch(() => undefined)
}

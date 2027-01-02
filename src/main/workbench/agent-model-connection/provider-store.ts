import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  ProviderCatalogSchema,
  ProviderSaveSchema,
  ProviderSummarySchema,
  type ProviderSave,
  type ProviderSummary
} from '../../../shared/workbench/agent-model-connection'
import { maxProviderNameLength } from '../../../shared/workbench/provider-import'
import { maskProviderKey } from '../../../shared/workbench/provider-key-mask'
import { inCredentialFileOrder } from '../../credentials/credential-file-io'
import { readModelConnectionFile, writeModelConnectionFile } from './model-connection-files'

const StoredProviderSchema = lazyZodSchema(() =>
  ProviderSummarySchema.omit({
    keyHint: true,
    keyConfigured: true,
    builtIn: true
  })
    .extend({ key: ProviderSaveSchema.shape.key.unwrap() })
    .strict()
    .refine(({ endpoints }) => new Set(endpoints.map(({ id }) => id)).size === endpoints.length)
)
const StoredBuiltInSchema = lazyZodSchema(() =>
  z
    .object({
      id: z.string().uuid(),
      revision: z.number().int().positive(),
      catalog: ProviderCatalogSchema.nullable()
    })
    .strict()
)
const StoreSchema = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    providers: z
      .array(StoredProviderSchema)
      .refine((providers) => new Set(providers.map(({ id }) => id)).size === providers.length),
    builtIns: z
      .array(StoredBuiltInSchema)
      .refine((entries) => new Set(entries.map(({ id }) => id)).size === entries.length)
      .optional()
  })
)

export type StoredBuiltIn = z.infer<typeof StoredBuiltInSchema>

type StoredProvider = z.infer<typeof StoredProviderSchema>
type ProviderStoreErrorCode =
  | 'conflict'
  | 'invalid-input'
  | 'credential-unverified'
  | 'proxy-auth-failed'
  | 'unknown'

export class ProviderStoreError extends Error {
  constructor(readonly code: ProviderStoreErrorCode) {
    super(code)
    this.name = 'ProviderStoreError'
  }
}

function summarize({ key, ...provider }: StoredProvider): ProviderSummary {
  return {
    ...provider,
    keyConfigured: key !== null,
    keyHint: maskProviderKey(key)
  }
}

function materializeProvider(input: ProviderSave, previous?: StoredProvider): StoredProvider {
  const { id, name, endpoints, catalog, icon, key } = ProviderSaveSchema.parse(input)
  const nextIcon = icon ?? previous?.icon
  return StoredProviderSchema.parse({
    id: id ?? randomUUID(),
    revision: (previous?.revision ?? 0) + 1,
    name,
    endpoints,
    ...(catalog ? { catalog } : {}),
    ...(nextIcon && nextIcon.kind !== 'default' ? { icon: nextIcon } : {}),
    key: key === undefined ? (previous?.key ?? null) : key
  })
}

function availableImportName(name: string, used: Set<string>): string {
  const base = name.trim()
  let next = base
  for (let i = 2; used.has(next.toLowerCase()); i++) {
    const suffix = ` (${i})`
    next = `${base.slice(0, maxProviderNameLength - suffix.length).trimEnd()}${suffix}`
  }
  used.add(next.toLowerCase())
  return next
}

type StoreSnapshot = {
  raw: Buffer | null
  state: z.infer<typeof StoreSchema>
  summaries: Map<string, ProviderSummary>
}

export function createModelProviderStore(filePath: string) {
  let snapshot: StoreSnapshot | undefined

  function run<T>(operation: () => Promise<T>): Promise<T> {
    return inCredentialFileOrder(filePath, async () => {
      try {
        return await operation()
      } catch (error) {
        throw error instanceof ProviderStoreError ? error : new ProviderStoreError('unknown')
      }
    })
  }

  async function load() {
    const raw = await readModelConnectionFile(filePath)
    if (snapshot && (raw === null ? snapshot.raw === null : snapshot.raw?.equals(raw))) {
      return snapshot
    }
    snapshot = undefined
    const state = raw
      ? StoreSchema.parse(JSON.parse(raw.toString('utf8')))
      : { version: 1 as const, providers: [] as StoredProvider[] }
    snapshot = {
      raw,
      state,
      summaries: new Map(state.providers.map((provider) => [provider.id, summarize(provider)]))
    }
    return snapshot
  }

  async function publish(
    state: z.infer<typeof StoreSchema>,
    expected: Buffer | null
  ): Promise<void> {
    const written = await writeModelConnectionFile(filePath, state, async () => {
      const current = await readModelConnectionFile(filePath)
      return expected === null ? current === null : current?.equals(expected) === true
    })
    if (!written) {
      throw new ProviderStoreError('conflict')
    }
    snapshot = undefined
  }

  return {
    list: () => run(async () => [...(await load()).summaries.values()]),
    listPrepared: () => run(async () => [...(snapshot ?? (await load())).summaries.values()]),
    listBuiltIns: () => run(async () => (await load()).state.builtIns ?? []),
    listBuiltInsPrepared: () => run(async () => (snapshot ?? (await load())).state.builtIns ?? []),
    initializeBuiltIns: (entries: StoredBuiltIn[]) =>
      run(async () => {
        const { raw, state } = await load()
        if (state.builtIns !== undefined) {
          return state.builtIns
        }
        await publish({ ...state, builtIns: entries }, raw)
        return entries
      }),
    updateBuiltIn: (id: string, expectedRevision: number, catalog: StoredBuiltIn['catalog']) =>
      run(async () => {
        const { raw, state } = await load()
        const entries = state.builtIns ?? []
        const previous = entries.find((entry) => entry.id === id)
        if (!previous || previous.revision !== expectedRevision) {
          throw new ProviderStoreError('conflict')
        }
        const next = StoredBuiltInSchema.parse({ id, revision: previous.revision + 1, catalog })
        await publish(
          { ...state, builtIns: entries.map((entry) => (entry.id === id ? next : entry)) },
          raw
        )
        return next
      }),
    read: (id: string) =>
      run(async () => {
        const { state, summaries } = await load()
        const provider = state.providers.find((entry) => entry.id === id)
        const summary = summaries.get(id)
        return provider && summary ? { ...summary, key: provider.key } : null
      }),
    listForImport: () =>
      run(async () => {
        const { state, summaries } = await load()
        return state.providers.map((provider) => ({
          summary: summaries.get(provider.id)!,
          key: provider.key
        }))
      }),
    saveImportBatch: (
      inputs: readonly (ProviderSave | null)[],
      builtInNames: ReadonlyMap<string, string>
    ) =>
      run(async () => {
        const { raw, state } = await load()
        const providers = [...state.providers]
        const used = new Set(providers.map(({ name }) => name.trim().toLowerCase()))
        for (const { id } of state.builtIns ?? []) {
          const name = builtInNames.get(id)
          if (name) {
            used.add(name.toLowerCase())
          }
        }
        const results = inputs.map((input) => {
          if (!input) {
            return null
          }
          const index = input.id ? providers.findIndex((provider) => provider.id === input.id) : -1
          const previous = providers[index]
          if (input.id && (!previous || previous.revision !== input.expectedRevision)) {
            return null
          }
          const normalized = previous
            ? input
            : { ...input, name: availableImportName(input.name, used) }
          const next = materializeProvider(normalized, previous)
          if (previous) {
            providers[index] = next
          } else {
            providers.push(next)
          }
          return summarize(next)
        })
        if (results.some(Boolean)) {
          await publish({ ...state, providers }, raw)
        }
        return results
      }),
    save: (input: ProviderSave) =>
      run(async () => {
        const { id, expectedRevision } = input
        const { raw, state } = await load()
        const providers = [...state.providers]
        const index = id === undefined ? -1 : providers.findIndex((entry) => entry.id === id)
        const previous = providers[index]
        if (
          (id !== undefined && (!previous || previous.revision !== expectedRevision)) ||
          (id === undefined && expectedRevision !== undefined)
        ) {
          throw new ProviderStoreError('conflict')
        }
        const next = materializeProvider(input, previous)
        if (previous) {
          providers[index] = next
        } else {
          providers.push(next)
        }
        await publish({ ...state, providers }, raw)
        return summarize(next)
      }),
    remove: (id: string, expectedRevision: number) =>
      run(async () => {
        const { raw, state } = await load()
        const providers = [...state.providers]
        const index = providers.findIndex((entry) => entry.id === id)
        if (index === -1 || providers[index].revision !== expectedRevision) {
          throw new ProviderStoreError('conflict')
        }
        providers.splice(index, 1)
        await publish({ ...state, providers }, raw)
      })
  }
}

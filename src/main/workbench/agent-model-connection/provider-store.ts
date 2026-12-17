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
    .refine(({ endpoints }) => endpoints.every(({ models }) => models.length > 0))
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
type ProviderStoreErrorCode = 'conflict' | 'invalid-input' | 'unknown'

export class ProviderStoreError extends Error {
  constructor(readonly code: ProviderStoreErrorCode) {
    super(code)
    this.name = 'ProviderStoreError'
  }
}

export function maskProviderKey(key: string | null): string {
  if (key === null) {
    return ''
  }
  return key.length >= 12 ? `${key.slice(0, 4)}••••${key.slice(-4)}` : '••••'
}

function summarize({ key, ...provider }: StoredProvider): ProviderSummary {
  return {
    ...provider,
    keyConfigured: key !== null,
    keyHint: maskProviderKey(key)
  }
}

export function createModelProviderStore(filePath: string) {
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
    const state = raw
      ? StoreSchema.parse(JSON.parse(raw.toString('utf8')))
      : { version: 1 as const, providers: [] as StoredProvider[] }
    return { raw, state }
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
  }

  return {
    list: () => run(async () => (await load()).state.providers.map(summarize)),
    listBuiltIns: () => run(async () => (await load()).state.builtIns ?? []),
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
        const provider = (await load()).state.providers.find((entry) => entry.id === id)
        return provider ? { ...summarize(provider), key: provider.key } : null
      }),
    save: (input: ProviderSave) =>
      run(async () => {
        const { id, expectedRevision, name, endpoints, catalog, key } =
          ProviderSaveSchema.parse(input)
        const { raw, state } = await load()
        const { providers } = state
        const index = id === undefined ? -1 : providers.findIndex((entry) => entry.id === id)
        const previous = providers[index]
        if (
          (id !== undefined && (!previous || previous.revision !== expectedRevision)) ||
          (id === undefined && expectedRevision !== undefined)
        ) {
          throw new ProviderStoreError('conflict')
        }
        const nextKey = key === undefined ? (previous?.key ?? null) : key
        const next: StoredProvider = StoredProviderSchema.parse({
          id: id ?? randomUUID(),
          revision: (previous?.revision ?? 0) + 1,
          name,
          endpoints,
          ...(catalog ? { catalog } : {}),
          key: nextKey
        })
        if (previous) {
          providers[index] = next
        } else {
          providers.push(next)
        }
        await publish(state, raw)
        return summarize(next)
      }),
    remove: (id: string, expectedRevision: number) =>
      run(async () => {
        const { raw, state } = await load()
        const { providers } = state
        const index = providers.findIndex((entry) => entry.id === id)
        if (index === -1 || providers[index].revision !== expectedRevision) {
          throw new ProviderStoreError('conflict')
        }
        providers.splice(index, 1)
        await publish(state, raw)
      })
  }
}

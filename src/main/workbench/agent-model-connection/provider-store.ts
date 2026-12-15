import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  ProviderSaveSchema,
  ProviderSummarySchema,
  type ProviderSave,
  type ProviderSummary
} from '../../../shared/workbench/agent-model-connection'
import { inCredentialFileOrder } from '../../credentials/credential-file-io'
import { readModelConnectionFile, writeModelConnectionFile } from './model-connection-files'

const StoredProviderSchema = ProviderSummarySchema.omit({ keyHint: true })
  .extend({ key: ProviderSaveSchema.shape.key.unwrap() })
  .strict()
  .refine(({ endpoints }) => new Set(endpoints.map(({ id }) => id)).size === endpoints.length)
const StoreSchema = z.object({
  version: z.literal(1),
  providers: z
    .array(StoredProviderSchema)
    .refine((providers) => new Set(providers.map(({ id }) => id)).size === providers.length)
})

type StoredProvider = z.infer<typeof StoredProviderSchema>
type ProviderStoreErrorCode = 'conflict' | 'missing-key' | 'unknown'

export class ProviderStoreError extends Error {
  constructor(readonly code: ProviderStoreErrorCode) {
    super(code)
    this.name = 'ProviderStoreError'
  }
}

function summarize({ key, ...provider }: StoredProvider): ProviderSummary {
  return { ...provider, keyHint: key.length > 4 ? key.slice(-4) : '' }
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
    const providers = raw ? StoreSchema.parse(JSON.parse(raw.toString('utf8'))).providers : []
    return { raw, providers }
  }

  async function publish(providers: StoredProvider[], expected: Buffer | null): Promise<void> {
    const written = await writeModelConnectionFile(
      filePath,
      { version: 1, providers },
      async () => {
        const current = await readModelConnectionFile(filePath)
        return expected === null ? current === null : current?.equals(expected) === true
      }
    )
    if (!written) {
      throw new ProviderStoreError('conflict')
    }
  }

  return {
    list: () => run(async () => (await load()).providers.map(summarize)),
    read: (id: string) =>
      run(async () => {
        const provider = (await load()).providers.find((entry) => entry.id === id)
        return provider ? { ...summarize(provider), key: provider.key } : null
      }),
    save: (input: ProviderSave) =>
      run(async () => {
        const { id, expectedRevision, name, endpoints, catalog, key } =
          ProviderSaveSchema.parse(input)
        const { raw, providers } = await load()
        const index = id === undefined ? -1 : providers.findIndex((entry) => entry.id === id)
        const previous = providers[index]
        if (
          (id !== undefined && (!previous || previous.revision !== expectedRevision)) ||
          (id === undefined && expectedRevision !== undefined)
        ) {
          throw new ProviderStoreError('conflict')
        }
        const nextKey = key ?? previous?.key
        if (nextKey === undefined) {
          throw new ProviderStoreError('missing-key')
        }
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
        await publish(providers, raw)
        return summarize(next)
      }),
    remove: (id: string, expectedRevision: number) =>
      run(async () => {
        const { raw, providers } = await load()
        const index = providers.findIndex((entry) => entry.id === id)
        if (index === -1 || providers[index].revision !== expectedRevision) {
          throw new ProviderStoreError('conflict')
        }
        providers.splice(index, 1)
        await publish(providers, raw)
      })
  }
}

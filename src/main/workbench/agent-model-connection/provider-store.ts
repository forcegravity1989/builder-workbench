import { randomUUID } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { z } from 'zod'
import { getSecretStore, type SecretStore } from '../../../shared/secure-storage/secret-store'
import {
  ProviderSaveSchema,
  ProviderSummarySchema,
  type ProviderSave,
  type ProviderSummary
} from '../../../shared/workbench/agent-model-connection'
import { inCredentialFileOrder, stageCredentialFile } from '../../credentials/credential-file-io'

const ENVELOPE_PREFIX = 'monica-model-providers:v1:'

const StoredProviderSchema = ProviderSummarySchema.omit({ keyHint: true })
  .extend({ key: ProviderSaveSchema.shape.key.unwrap() })
  .strict()
  .refine(({ endpoints }) => new Set(endpoints.map(({ id }) => id)).size === endpoints.length)
const StoreSchema = z
  .array(StoredProviderSchema)
  .refine((providers) => new Set(providers.map(({ id }) => id)).size === providers.length)

type StoredProvider = z.infer<typeof StoredProviderSchema>
type ProviderStoreErrorCode = 'conflict' | 'missing-key' | 'unsealed' | 'unknown'

export class ProviderStoreError extends Error {
  constructor(readonly code: ProviderStoreErrorCode) {
    super(code)
    this.name = 'ProviderStoreError'
  }
}

function osKeychain(): SecretStore {
  try {
    const store = getSecretStore()
    if (
      store.describeSealing?.().kind === 'os-keychain' &&
      !store.mockKeychain?.() &&
      store.isEncryptionAvailable()
    ) {
      return store
    }
  } catch {
    // The host can withhold access to the keychain.
  }
  throw new ProviderStoreError('unsealed')
}

function summarize({ key, ...provider }: StoredProvider): ProviderSummary {
  return { ...provider, keyHint: key.length > 4 ? key.slice(-4) : '' }
}

async function readEnvelope(path: string): Promise<Buffer | null> {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  })
  if (!stat) {
    return null
  }
  if (!stat.isFile()) {
    throw new ProviderStoreError('unknown')
  }
  return readFile(path)
}

function unseal(envelope: Buffer): StoredProvider[] {
  const text = envelope.toString('utf8')
  if (!text.startsWith(ENVELOPE_PREFIX)) {
    throw new ProviderStoreError('unknown')
  }
  const payload = text.slice(ENVELOPE_PREFIX.length)
  const ciphertext = Buffer.from(payload, 'base64')
  if (ciphertext.length === 0 || ciphertext.toString('base64') !== payload) {
    throw new ProviderStoreError('unknown')
  }
  return StoreSchema.parse(JSON.parse(osKeychain().decryptString(ciphertext)))
}

function seal(providers: StoredProvider[]): string {
  try {
    const store = osKeychain()
    const ciphertext = store.encryptString(JSON.stringify(providers))
    if (ciphertext.length > 0) {
      return ENVELOPE_PREFIX + ciphertext.toString('base64')
    }
  } catch {
    // Keychain errors may contain sensitive details.
  }
  throw new ProviderStoreError('unsealed')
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
    const envelope = await readEnvelope(filePath)
    return { envelope, providers: envelope ? unseal(envelope) : [] }
  }

  async function publish(providers: StoredProvider[], expected: Buffer | null): Promise<void> {
    let unchanged = false
    await stageCredentialFile(filePath, seal(providers), {
      createDirectory: true,
      durable: true,
      shouldPublish: async () => {
        const current = await readEnvelope(filePath)
        unchanged = expected === null ? current === null : current?.equals(expected) === true
        return unchanged
      }
    })
    if (!unchanged) {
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
        const { id, expectedRevision, name, endpoints, key } = ProviderSaveSchema.parse(input)
        const { envelope, providers } = await load()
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
          key: nextKey
        })
        if (previous) {
          providers[index] = next
        } else {
          providers.push(next)
        }
        await publish(providers, envelope)
        return summarize(next)
      }),
    remove: (id: string, expectedRevision: number) =>
      run(async () => {
        const { envelope, providers } = await load()
        const index = providers.findIndex((entry) => entry.id === id)
        if (index === -1 || providers[index].revision !== expectedRevision) {
          throw new ProviderStoreError('conflict')
        }
        providers.splice(index, 1)
        await publish(providers, envelope)
      })
  }
}

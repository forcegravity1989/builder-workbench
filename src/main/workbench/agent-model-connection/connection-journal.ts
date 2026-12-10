import { z } from 'zod'
import {
  ModelConnectionAgentSchema,
  ModelConnectionSummarySchema
} from '../../../shared/workbench/agent-model-connection'
import { getSecretStore } from '../../../shared/secure-storage/secret-store'
import { stageCredentialFile } from '../../credentials/credential-file-io'
import { readPrivateRegularFile } from './native-config'

const CredentialSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('managed'), path: z.string(), digest: z.string() }),
  z.object({ kind: z.literal('environment'), name: z.string(), digest: z.string() })
])
const RetiredCredentialSchema = z.object({
  configPath: z.string(),
  path: z.string(),
  digest: z.string()
})
const FieldPathSchema = z.array(z.string()).min(1)
const FieldReadingSchema = z.object({ path: FieldPathSchema, value: z.json().optional() })
const AppliedConnectionSchema = z.object({
  summary: ModelConnectionSummarySchema,
  version: z.string(),
  readers: z.array(ModelConnectionAgentSchema),
  credential: CredentialSchema,
  fields: z.array(
    z.object({ path: FieldPathSchema, before: z.json().optional(), after: z.json() })
  ),
  missingParents: z.array(FieldPathSchema),
  createdConfig: z.boolean()
})
const PendingSchema = z.object({
  agent: ModelConnectionAgentSchema,
  path: z.string(),
  configStage: z.string().optional(),
  before: z.array(FieldReadingSchema),
  after: z.array(FieldReadingSchema),
  next: AppliedConnectionSchema.nullable()
})
const JournalSchema = z.object({
  version: z.literal(1),
  connections: z.array(AppliedConnectionSchema),
  retired: z.array(RetiredCredentialSchema).optional(),
  pending: PendingSchema.optional()
})

export type AppliedConnection = z.infer<typeof AppliedConnectionSchema>
export type ConnectionJournal = z.infer<typeof JournalSchema>
export type RetiredCredential = z.infer<typeof RetiredCredentialSchema>

export function journalSealingAvailable(): boolean {
  const store = getSecretStore()
  return (
    store.describeSealing?.().kind === 'os-keychain' &&
    store.mockKeychain?.() !== true &&
    store.isEncryptionAvailable()
  )
}

export function createConnectionJournal(file: string): {
  read(): Promise<ConnectionJournal>
  save(data: ConnectionJournal): Promise<void>
} {
  return {
    async read() {
      const sealed = await readPrivateRegularFile(file)
      if (sealed === null) {
        return { version: 1, connections: [] }
      }
      const raw = getSecretStore().decryptString(Buffer.from(sealed, 'base64'))
      return JournalSchema.parse(JSON.parse(raw))
    },
    async save(data) {
      if (!journalSealingAvailable()) {
        throw new Error('Model connection state must be sealed')
      }
      const sealed = getSecretStore().encryptString(JSON.stringify(data))
      await stageCredentialFile(file, sealed.toString('base64'), {
        createDirectory: true,
        durable: true
      })
    }
  }
}

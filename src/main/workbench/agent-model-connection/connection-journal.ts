import { z } from 'zod'
import {
  ModelConnectionAgentSchema,
  ModelConnectionSummarySchema
} from '../../../shared/workbench/agent-model-connection'
import { readModelConnectionFile, writeModelConnectionFile } from './model-connection-files'

const DshRefSchema = z.string().regex(/^MONICA_MODEL_[A-F0-9]{32}$/u)
const CredentialSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('managed'), path: z.string(), digest: z.string() }),
  z.object({ kind: z.literal('dsh-ref'), path: z.string(), ref: DshRefSchema, digest: z.string() }),
  z.object({ kind: z.literal('environment'), name: z.string(), digest: z.string() })
])
const RetiredCredentialSchema = z.object({
  configPath: z.string(),
  path: z.string(),
  ref: DshRefSchema.optional(),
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
  removesConfig: z.literal(true).optional(),
  publicationConfirmed: z.literal(true).optional(),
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

export function createConnectionJournal(file: string): {
  read(): Promise<ConnectionJournal>
  save(data: ConnectionJournal): Promise<void>
} {
  return {
    async read() {
      const raw = await readModelConnectionFile(file)
      if (raw === null) {
        return { version: 1, connections: [] }
      }
      return JournalSchema.parse(JSON.parse(raw.toString('utf8')))
    },
    async save(data) {
      await writeModelConnectionFile(file, data)
    }
  }
}

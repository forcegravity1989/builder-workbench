import { isDeepStrictEqual } from 'node:util'
import { fileIdentityKey } from '../../filesystem/file-identity-key'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  isOpenCodeModelConnectionAgent,
  ModelConnectionAgentSchema,
  ModelConnectionSummarySchema
} from '../../../shared/workbench/agent-model-connection'
import { readModelConnectionFile, writeModelConnectionFile } from './model-connection-files'

const DshRefSchema = lazyZodSchema(() => z.string().regex(/^MONICA_MODEL_[A-F0-9]{32}$/u))
const ClaudeCredentialFieldSchema = lazyZodSchema(() =>
  z.enum(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'])
)
const CredentialSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('unmanaged') }),
    z.object({ kind: z.literal('managed'), path: z.string(), digest: z.string() }),
    z.object({
      kind: z.literal('dsh-ref'),
      path: z.string(),
      ref: DshRefSchema,
      digest: z.string()
    }),
    z.object({
      kind: z.literal('settings'),
      path: z.string(),
      digest: z.string(),
      field: ClaudeCredentialFieldSchema.optional(),
      fields: z.array(ClaudeCredentialFieldSchema).min(1).max(2).optional()
    }),
    z.object({
      kind: z.literal('inline-byok'),
      format: z.enum(['grok', 'copilot']),
      path: z.string(),
      digest: z.string(),
      names: z.array(z.string()).min(1).max(500)
    }),
    z.object({ kind: z.literal('environment'), name: z.string(), digest: z.string() })
  ])
)
const RetiredCredentialSchema = lazyZodSchema(() =>
  z.object({
    configPath: z.string(),
    path: z.string(),
    ref: DshRefSchema.optional(),
    digest: z.string()
  })
)
const FieldPathSchema = lazyZodSchema(() => z.array(z.string()).min(1))
const FieldReadingSchema = lazyZodSchema(() =>
  z.object({ path: FieldPathSchema, value: z.json().optional() })
)
const CopilotRegistrationSchema = lazyZodSchema(() =>
  z.object({
    provider: z.object({ name: z.string() }).catchall(z.json()),
    models: z.array(z.object({ id: z.string() }).catchall(z.json())).max(500)
  })
)
const CopilotRegistrySchema = lazyZodSchema(() =>
  z.object({
    path: z.string(),
    registration: CopilotRegistrationSchema,
    created: z.boolean(),
    originalTables: z.object({
      providers: z.enum(['absent', 'null', 'array']),
      models: z.enum(['absent', 'null', 'array'])
    })
  })
)
const CopilotRegistryPublishSchema = lazyZodSchema(() =>
  z.object({
    path: z.string(),
    id: z.uuid(),
    before: z.string().nullable(),
    bridge: z.string().nullable(),
    after: z.string().nullable()
  })
)
const AppliedConnectionSchema = lazyZodSchema(() =>
  z.object({
    summary: ModelConnectionSummarySchema,
    version: z.string(),
    readers: z.array(ModelConnectionAgentSchema),
    credential: CredentialSchema,
    fields: z.array(
      z.object({ path: FieldPathSchema, before: z.json().optional(), after: z.json().optional() })
    ),
    missingParents: z.array(FieldPathSchema),
    createdConfig: z.boolean(),
    registry: CopilotRegistrySchema.optional()
  })
)
const PendingSchema = lazyZodSchema(() =>
  z.object({
    agent: ModelConnectionAgentSchema,
    path: z.string(),
    configStage: z.string().optional(),
    removesConfig: z.literal(true).optional(),
    publicationConfirmed: z.literal(true).optional(),
    before: z.array(FieldReadingSchema),
    after: z.array(FieldReadingSchema),
    next: AppliedConnectionSchema.nullable(),
    registry: CopilotRegistryPublishSchema.optional()
  })
)
const JournalSchema = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    connections: z.array(AppliedConnectionSchema),
    retired: z.array(RetiredCredentialSchema).optional(),
    pending: PendingSchema.optional()
  })
)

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
      const state = JournalSchema.parse(JSON.parse(raw.toString('utf8')))
      const connections: AppliedConnection[] = []
      for (const entry of state.connections) {
        const previous = isOpenCodeModelConnectionAgent(entry.summary.agent)
          ? connections.find(
              (item) =>
                isOpenCodeModelConnectionAgent(item.summary.agent) &&
                fileIdentityKey(item.summary.path) === fileIdentityKey(entry.summary.path)
            )
          : undefined
        if (previous) {
          const { agent: _leftAgent, ...left } = previous.summary
          const { agent: _rightAgent, ...right } = entry.summary
          if (
            !isDeepStrictEqual(left, right) ||
            !isDeepStrictEqual(previous.fields, entry.fields) ||
            !isDeepStrictEqual(previous.credential, entry.credential) ||
            !isDeepStrictEqual(previous.missingParents, entry.missingParents) ||
            previous.createdConfig !== entry.createdConfig
          ) {
            throw new Error('Conflicting OpenCode ownership records')
          }
        } else {
          connections.push(entry)
        }
      }
      return { ...state, connections }
    },
    async save(data) {
      await writeModelConnectionFile(file, data)
    }
  }
}

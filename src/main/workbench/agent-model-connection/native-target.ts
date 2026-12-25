import type {
  ModelConnectionAgent,
  ModelConnectionMappings,
  ModelConnectionNotice,
  NativeUnavailableReason,
  ProviderProtocol
} from '../../../shared/workbench/agent-model-connection'

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue }
export type NativeField = { path: string[]; value?: JsonValue }
export type NativeSelection = {
  providerId: string
  providerName?: string
  nativeNamespace?: string
  models?: string[]
  protocol: ProviderProtocol
  baseUrl: string
  model: string
  mappings?: ModelConnectionMappings
}

export type NativeTargetInput = {
  agent: ModelConnectionAgent
  command: string
  args: string
  env: NodeJS.ProcessEnv
  cwd: string
  home: string
  shellPath?: string
  agentEnv: Record<string, string>
  managedClaude: boolean
}

export type NativeTarget = {
  path: string
  version: string
  protocols: readonly ProviderProtocol[]
  inputs?: { path: string; digest: string | null }[]
  readers: ModelConnectionAgent[]
  models?: readonly string[]
  notices?: ModelConnectionNotice[]
  runtimeRevision?: string
  credential:
    | { kind: 'settings' }
    | { kind: 'managed' }
    | { kind: 'dsh-ref'; path: string }
    | { kind: 'inline-byok' }
  patches(
    selection: NativeSelection,
    credentialSource: string | null,
    previous?: NativeSelection
  ): NativeField[] | null
}

export type NativeAvailability =
  | { kind: 'ready'; target: NativeTarget }
  | { kind: 'unavailable'; reason: NativeUnavailableReason }

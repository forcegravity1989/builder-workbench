import type {
  ModelConnectionAgent,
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
export type NativeField = { path: string[]; value: JsonValue }
export type NativeSelection = {
  providerId: string
  protocol: ProviderProtocol
  baseUrl: string
  model: string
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
  credential:
    | { kind: 'managed' }
    | { kind: 'dsh-ref'; path: string }
    | { kind: 'environment'; name: string; activeDigest: string | null }
  patches(
    selection: NativeSelection,
    credentialSource: string | null,
    previous?: NativeSelection
  ): NativeField[] | null
}

export type NativeAvailability =
  | { kind: 'ready'; target: NativeTarget }
  | { kind: 'unavailable'; reason: NativeUnavailableReason }

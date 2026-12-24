import type {
  ProviderProtocol,
  ProviderSummary
} from '../../../../../src/shared/workbench/agent-model-connection'
import type { ProviderKeyHint } from '../../../../../src/shared/workbench/provider-key-mask'

export const sourceDetails = {
  claude: { label: 'Claude Code', path: '~/.claude/settings.json' },
  opencode: { label: 'OpenCode', path: '~/.config/opencode/opencode.jsonc' },
  dsh: { label: 'DeepSeek Harness', path: '~/.dsh/profiles/dsh-tui/cordis.patch.yml' },
  'cc-switch': { label: 'CC Switch', path: '~/.cc-switch/cc-switch.db' },
  magpie: { label: 'Magpie', path: '~/.config/magpie/providers.json' }
}

export type Source = keyof typeof sourceDetails
export type PreviewCandidate = {
  id: string
  name: string
  protocol: ProviderProtocol
  baseUrl: string
  models: string[]
  keyHint: ProviderKeyHint | null
  matchingProviders: { provider: ProviderSummary; sameKey: boolean }[]
  revision: number
}

export type ImportChoice = {
  selected: boolean
  mode: '' | 'new' | 'update'
  name?: string
  providerId?: string
  keyMode: 'skip' | 'copy' | 'keep'
}
export const maxImportNameLength = 120

export function defaultImportName(baseUrl: string) {
  return new URL(baseUrl).hostname.slice(0, maxImportNameLength)
}

export function availableImportName(name: string, providers: ProviderSummary[]) {
  const used = new Set(providers.map((provider) => provider.name.trim().toLowerCase()))
  let next = name
  for (let i = 2; used.has(next.toLowerCase()); i++) {
    const suffix = ` (${i})`
    next = `${name.slice(0, maxImportNameLength - suffix.length).trimEnd()}${suffix}`
  }
  return next
}

export function importPlan(row: PreviewCandidate, choice: ImportChoice) {
  const target = row.matchingProviders.find(({ provider }) => provider.id === choice.providerId)
  const name = (choice.name ?? defaultImportName(row.baseUrl)).trim()
  const old = choice.mode === 'update' ? target?.provider : undefined
  const oldEndpoint = old?.endpoints.find(({ protocol }) => protocol === row.protocol)
  const addressChanged = !!old && oldEndpoint?.baseUrl !== row.baseUrl
  const models = row.models.filter((model) => !oldEndpoint?.models.includes(model))
  const copyKey = choice.keyMode === 'copy' && !!row.keyHint
  const keyChanged = !!old && copyKey && !target?.sameKey
  const ready =
    (choice.keyMode !== 'copy' || copyKey) &&
    (choice.mode === 'update'
      ? !!old && (addressChanged || keyChanged || models.length > 0)
      : choice.mode === 'new' && name.length > 0 && name.length <= maxImportNameLength)
  return { ready, name, old, oldEndpoint, addressChanged, models, copyKey, keyChanged }
}

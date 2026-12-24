import type { TuiAgent } from '../../../../../src/shared/agent-launch/catalog/tui-agent'
import { mockAgentDetection } from './review-agent-detection'
import { getDefaultSettings } from '../../../../../src/shared/orca-profiles/constants'
import type {
  ModelConnectionApi,
  ProviderProtocol,
  ProviderSave,
  ProviderSummary
} from '../../../../../src/shared/workbench/agent-model-connection'
import { maskProviderKey } from '../../../../../src/shared/workbench/provider-key-mask'
import { useAppStore } from '@/store'
import { notifyModelConnectionChange } from '@/workbench/agent-model-connection/model-connection-data'
import {
  availableImportName,
  defaultImportName,
  importPlan,
  sourceDetails,
  type ImportChoice,
  type PreviewCandidate,
  type Source
} from './review-import-plan'

export const scenarios = {
  normal: '常规导入',
  recovery: '首次读取失败，下次打开恢复',
  partial: '确认时单项配置变化',
  storage: '保存失败后重试'
}
export type Scenario = keyof typeof scenarios
export const isScenario = (value: string): value is Scenario => value in scenarios
type ReadState = 'reading' | 'failed' | 'ready'
type Candidate = {
  id: string
  source: Source
  name?: string
  protocol: ProviderProtocol
  baseUrl: string
  models: string[]
  keyCount?: number
}
export type Result = { id: string; name: string; status: 'added' | 'updated' | 'stale' }

const updatedId = 'ed7845f9-6ba6-4ae7-8b16-98a5a68bffa1'
const duplicateId = '328251c6-3cd0-4e0a-8d6d-2ab2fcc9e202'
const dailyGatewayId = '84924e6a-6dd9-47a4-8e30-87f06d50b3f2'
const magpieGatewayId = '6d94bb9e-e2a8-4002-955a-de4488b65725'
const primary = 'https://gateway.example/v1'
const magpieUrl = 'https://api.magpie.example:8443/v1'
const rows: Candidate[] = [
  {
    id: 'claude-team',
    source: 'claude',
    name: 'Claude 团队接入',
    protocol: 'anthropic',
    baseUrl: 'https://claude.example',
    models: ['claude-sonnet'],
    keyCount: 1
  },
  {
    id: 'open-models',
    source: 'opencode',
    name: 'OpenCode 开发环境',
    protocol: 'openai-chat',
    baseUrl: 'https://opencode.example/v1',
    models: ['code-large']
  },
  {
    id: 'open-empty',
    source: 'opencode',
    protocol: 'openai-chat',
    baseUrl: 'https://staging.example/v1',
    models: []
  },
  {
    id: 'cc-new',
    source: 'cc-switch',
    name: '团队代码网关（海外测试与持续集成环境）',
    protocol: 'openai-responses',
    baseUrl: 'https://coding.example/v1',
    models: ['code-next'],
    keyCount: 1
  },
  {
    id: 'cc-update',
    source: 'cc-switch',
    name: '团队共享网关',
    protocol: 'openai-chat',
    baseUrl: primary,
    models: ['core-chat', 'core-code'],
    keyCount: 1
  },
  {
    id: 'cc-empty',
    source: 'cc-switch',
    name: '团队共享网关',
    protocol: 'anthropic',
    baseUrl: 'https://backup.example/api',
    models: []
  },
  {
    id: 'cc-duplicate',
    source: 'cc-switch',
    name: '研发只读网关',
    protocol: 'openai-chat',
    baseUrl: 'https://readonly.example/v1',
    models: ['read-only']
  },
  {
    id: 'magpie-multi',
    source: 'magpie',
    name: 'Magpie 多模型网关',
    protocol: 'openai-chat',
    baseUrl: magpieUrl,
    models: ['team-chat', 'team-code'],
    keyCount: 2
  },
  {
    id: 'magpie-no-match',
    source: 'magpie',
    name: '日常开发网关',
    protocol: 'anthropic',
    baseUrl: 'https://new-route.example',
    models: ['daily-model']
  }
]

const isSource = (value: string): value is Source => value in sourceDetails
const sources = Object.keys(sourceDetails).filter(isSource)
const builtInPresets = [
  { id: 'b251449c-0923-4ff4-89d4-6c0913cd47a0', name: 'AI PDU Coding' },
  { id: '73a9fd5f-3b41-424b-bf78-b35b3df3f57d', name: 'GTS 专业智能体' }
]
const demoSecret = 'sk-review-example-only-4G7N'
const keys = new Map<string, string>()
let providers: ProviderSummary[] = []
let scanRun = 0
let scenario: Scenario = 'normal'
let stale = false
let failedSave = false
const readingReads = (): Record<Source, ReadState> =>
  Object.fromEntries(sources.map((id) => [id, 'reading'] as const))
let reads = readingReads()

function makeProvider(data: ProviderSave): ProviderSummary {
  const { key, expectedRevision: _, ...provider } = data
  const id = data.id ?? crypto.randomUUID()
  const previous = providers.find((item) => item.id === id)
  if (key !== undefined) {
    if (key) {
      keys.set(id, key)
    } else {
      keys.delete(id)
    }
  }
  return {
    ...provider,
    id,
    revision: (previous?.revision ?? 0) + 1,
    keyHint: maskProviderKey(keys.get(id) ?? ''),
    keyConfigured: keys.has(id)
  }
}

function put(provider: ProviderSummary) {
  providers = providers.some(({ id }) => id === provider.id)
    ? providers.map((item) => (item.id === provider.id ? provider : item))
    : [...providers, provider]
}

function catalog(protocol: ProviderProtocol, models: string[]) {
  return models.map((id) => ({
    id,
    protocols: [{ protocol, source: 'manual' as const, enabled: true }]
  }))
}

function seed(
  id: string,
  name: string,
  baseUrl: string,
  protocol: ProviderProtocol,
  models: string[],
  key?: string
) {
  return makeProvider({
    id,
    name,
    endpoints: [{ id: crypto.randomUUID(), baseUrl, protocol, models }],
    catalog: catalog(protocol, models),
    key
  })
}

export function resetReview(next: Scenario) {
  scenario = next
  stale = false
  failedSave = false
  reads = readingReads()
  keys.clear()
  providers = []
  providers = [
    ...builtInPresets.map(({ id, name }) => ({
      ...seed(id, name, 'https://maas.example/v1', 'openai-chat', ['Auto Chat']),
      builtIn: 'signed-out' as const
    })),
    seed(
      updatedId,
      '团队网关（本机命名）',
      primary,
      'openai-chat',
      ['core-chat', 'local-model'],
      demoSecret
    ),
    seed(duplicateId, '研发只读网关', 'https://readonly.example/v1', 'openai-chat', ['read-only']),
    seed(
      dailyGatewayId,
      '日常开发网关',
      'https://old-route.example',
      'openai-chat',
      ['daily-model'],
      candidateKey('magpie-multi:0')
    ),
    seed(magpieGatewayId, 'Magpie 本机网关', magpieUrl, 'openai-chat', ['team-chat'])
  ]
  scanSources(true)
  notifyModelConnectionChange()
}

export function scanSources(startup = false) {
  const run = ++scanRun
  window.setTimeout(
    () => {
      if (run !== scanRun) {
        return
      }
      reads = {
        claude: 'ready',
        opencode: 'ready',
        dsh: 'ready',
        'cc-switch': 'ready',
        magpie: scenario === 'recovery' && startup ? 'failed' : 'ready'
      }
    },
    startup ? 320 : 650
  )
}

export function previewRows(source: Source): PreviewCandidate[] {
  return rows
    .filter((row) => row.source === source)
    .flatMap(({ id: sourceId, keyCount = 0, name, protocol, baseUrl, models }) => {
      const changedBeforeSave = sourceId === 'cc-new' && stale
      return Array.from({ length: keyCount || 1 }, (_, index): PreviewCandidate => {
        const id = keyCount > 1 ? `${sourceId}:${index}` : sourceId
        const sourceKey = keyCount ? candidateKey(id) : null
        const matchingProviders = providers.flatMap((provider) => {
          if (provider.builtIn) {
            return []
          }
          const sameKey = !!sourceKey && keys.get(provider.id) === sourceKey
          const sameAddress = provider.endpoints.some((endpoint) => endpoint.baseUrl === baseUrl)
          return sameAddress || sameKey ? [{ provider, sameKey }] : []
        })
        return {
          id,
          name: name ?? defaultImportName(baseUrl),
          protocol,
          baseUrl,
          models: changedBeforeSave ? ['code-next', 'code-review'] : models,
          keyHint: sourceKey ? maskProviderKey(sourceKey) : null,
          matchingProviders,
          revision: changedBeforeSave ? 2 : 1
        }
      })
    })
}

function candidateKey(id: string) {
  const [name, index = '0'] = id.split(':')
  return `sk-review-${name}-dummy-2XR${Number(index) + 1}`
}

function sourceState(source: Source) {
  const read = reads[source]
  return {
    read,
    count: read === 'ready' ? previewRows(source).length : undefined
  }
}

export async function applyReview(
  source: Source,
  selected: { row: PreviewCandidate; choice: ImportChoice }[]
): Promise<Result[] | null> {
  await new Promise((resolve) => window.setTimeout(resolve, 400))
  if (scenario === 'storage' && !failedSave) {
    failedSave = true
    return null
  }
  if (scenario === 'partial' && selected.some(({ row }) => row.id === 'cc-new')) {
    stale = true
  }
  const results = selected.map(({ row, choice }): Result => {
    const current = previewRows(source).find(({ id }) => id === row.id)
    const plan = current ? importPlan(current, choice) : null
    if (
      !current ||
      current.revision !== row.revision ||
      !plan?.ready ||
      plan.old?.revision !== importPlan(row, choice).old?.revision
    ) {
      const expected = importPlan(row, choice)
      return { id: row.id, name: expected.old?.name ?? expected.name, status: 'stale' }
    }
    const { old, oldEndpoint } = plan
    const models = [...new Set([...(oldEndpoint?.models ?? []), ...current.models])]
    const endpoints = [
      ...(old?.endpoints.filter(({ protocol }) => protocol !== row.protocol) ?? []),
      {
        id: oldEndpoint?.id ?? crypto.randomUUID(),
        protocol: row.protocol,
        baseUrl: row.baseUrl,
        models
      }
    ]
    const merged = [...(old?.catalog ?? [])]
    for (const addition of catalog(row.protocol, current.models)) {
      const at = merged.findIndex(({ id }) => id === addition.id)
      if (at === -1) {
        merged.push(addition)
      } else if (!merged[at].protocols.some(({ protocol }) => protocol === row.protocol)) {
        merged[at] = { ...merged[at], protocols: [...merged[at].protocols, ...addition.protocols] }
      }
    }
    const provider = makeProvider({
      id: old?.id,
      name: old?.name ?? availableImportName(plan.name, providers),
      endpoints,
      catalog: merged,
      key: plan.copyKey ? candidateKey(current.id) : undefined
    })
    put(provider)
    return { id: row.id, name: provider.name, status: old ? 'updated' : 'added' }
  })
  notifyModelConnectionChange()
  return results
}

export function installReviewHost(installedAgents: TuiAgent[] = []) {
  const ok = <T>(value: T) => ({ ok: true as const, value })
  const emptyList = async () => []
  const noListener = () => () => {}
  const unconfigured = { getStatus: async () => ({ configured: false }) }
  const signedOut = { getStatus: async () => ({ signedIn: false }) }
  let settings = { ...getDefaultSettings('C:\\Demo'), uiLanguage: 'zh' as const }
  let importReview: { token: string; source: Source; rows: PreviewCandidate[] } | undefined
  const agentModelConnection = {
    scanProviderImports: async (refresh) => {
      if (refresh) {
        scanSources()
      }
      await new Promise((resolve) => window.setTimeout(resolve, refresh ? 670 : 340))
      return ok({
        claude: sourceState('claude').count ?? null,
        opencode: sourceState('opencode').count ?? null,
        dsh: sourceState('dsh').count ?? null,
        'cc-switch': sourceState('cc-switch').count ?? null,
        magpie: sourceState('magpie').count ?? null
      })
    },
    previewProviderImport: async (source) => {
      const rows = previewRows(source)
      const token = crypto.randomUUID()
      importReview = { token, source, rows }
      return ok({
        token,
        path: sourceDetails[source].path,
        rows: rows.map(({ id, protocol, baseUrl, models, keyHint, matchingProviders }) => ({
          id,
          endpoints: [{ protocol, baseUrl, models }],
          keyHint,
          matchingProviders
        }))
      })
    },
    commitProviderImport: async (input) => {
      const review = importReview
      if (!review || review.token !== input.token) {
        return { ok: false, code: 'stale-preview' }
      }
      const choices = input.rows.flatMap((choice) => {
        const row = review.rows.find(({ id }) => id === choice.id)
        const keyMode = choice.copyKey ? 'copy' : choice.mode === 'update' ? 'keep' : 'skip'
        return row
          ? [{ row, choice: { ...choice, keyMode, selected: true } satisfies ImportChoice }]
          : []
      })
      const saved = await applyReview(review.source, choices)
      return saved ? ok(saved) : { ok: false, code: 'unknown' }
    },
    list: async () =>
      ok({
        providers: [...providers],
        missingBuiltIns: builtInPresets.filter(
          (item) => !providers.some(({ id }) => item.id === id)
        ),
        connections: [],
        connectionIssues: {}
      }),
    onProviderKeysChanged: noListener,
    readProviderKey: async ({ id }) =>
      ok({ key: keys.get(id) ?? '', keyHint: maskProviderKey(keys.get(id) ?? '') }),
    retryProviderKey: async () => ok(null),
    save: async (data) => {
      const provider = makeProvider(data)
      put(provider)
      return ok(provider)
    },
    saveBuiltIn: async ({ id, catalog: models }) => {
      const current = providers.find((item) => item.id === id)!
      const provider = { ...current, catalog: models, revision: current.revision + 1 }
      put(provider)
      return ok(provider)
    },
    removeProvider: async ({ id }) => {
      providers = providers.filter((item) => item.id !== id)
      keys.delete(id)
      return ok(null)
    },
    addBuiltIn: async (id) => {
      const name = builtInPresets.find((item) => item.id === id)?.name ?? '内置提供商'
      const provider = {
        ...seed(id, name, 'https://maas.example/v1', 'openai-chat', ['Auto Chat']),
        builtIn: 'signed-out' as const
      }
      put(provider)
      return ok(provider)
    },
    probe: async ({ model }) =>
      model
        ? ok({ kind: 'model-response' as const })
        : ok({ kind: 'model-list' as const, models: ['demo-chat', 'demo-code'] }),
    startProviderTest: async () => ok(crypto.randomUUID()),
    stopProviderTest: async () => ok(null)
  } satisfies Partial<ModelConnectionApi>
  useAppStore.setState({ settings })
  Object.defineProperty(window, 'api', {
    value: {
      agentModelConnection,
      settings: {
        get: async () => settings,
        update: async (updates: Partial<typeof settings>) =>
          (settings = { ...settings, ...updates })
      },
      claudeAccounts: {
        list: async () => ({ accounts: [], activeAccountId: null, activeAccountIdByRuntime: {} })
      },
      codexAccounts: {
        list: async () => ({ accounts: [], activeAccountId: null, activeAccountIdByRuntime: {} }),
        onPendingLoginUrlChanged: noListener,
        getPendingLoginUrl: async () => null
      },
      codexConfigSync: { status: async () => ({ state: 'idle' }) },
      cursorAccounts: signedOut,
      grokAccounts: signedOut,
      copilotAccounts: signedOut,
      opencodeGoCredentials: unconfigured,
      minimaxCredentials: unconfigured,
      deepseekCredentials: unconfigured,
      zcodePlanCredentials: unconfigured,
      ...mockAgentDetection(installedAgents),
      runtimeEnvironments: { list: emptyList },
      speech: { getModelStates: emptyList },
      runtime: {
        call: async ({ method }: { method: string }) => {
          if (method === 'agentCliUpdate.check') {
            return { ok: true, result: { updates: [], current: [], channelLags: [] } }
          }
          if (method === 'bots.list') {
            return { ok: true, result: { bots: [], waits: {} } }
          }
          if (method === 'accounts.antigravityList') {
            return {
              ok: true,
              result: {
                accounts: [],
                activeAccountId: null,
                selectedAccountId: null,
                currentAccount: null,
                agyInstalled: false
              }
            }
          }
          if (method === 'accounts.listData') {
            const empty = { accounts: [], activeAccountId: null }
            return { ok: true, result: { opencode: empty, devin: empty } }
          }
          return {
            ok: false,
            error: { code: 'unavailable', message: '仅演示本机模型提供商配置。' }
          }
        }
      },
      rateLimits: {},
      updater: {
        getVersion: async () => '0.0.0',
        getVersionInfo: async () => ({ productVersion: '0.0.0', upstreamVersion: null })
      },
      window: { onCloseRequested: noListener }
    }
  })
  resetReview('normal')
  return agentModelConnection
}

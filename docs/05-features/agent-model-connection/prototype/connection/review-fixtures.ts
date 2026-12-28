import { createTwoFilesPatch } from 'diff'
import { claudeEnvInsertionIndex } from '../../../../../src/main/workbench/agent-model-connection/claude-env'
import type {
  ProviderProtocol,
  ProviderSave,
  ProviderSummary
} from '../../../../../src/shared/workbench/agent-model-connection'

export const agents = ['claude', 'opencode', 'opencode2', 'dsh', 'copilot', 'grok'] as const
export type ReviewAgent = (typeof agents)[number]
export const names: Record<ReviewAgent, string> = {
  claude: 'Claude Code',
  opencode: 'OpenCode 1.x',
  opencode2: 'OpenCode 2.x',
  dsh: 'DeepSeek Harness',
  copilot: 'Copilot CLI',
  grok: 'Grok Build'
}
export const paths: Record<ReviewAgent, string> = {
  claude: '~/.claude/settings.json',
  opencode: '~/.config/opencode/opencode.jsonc',
  opencode2: '~/.config/opencode/opencode.jsonc',
  dsh: '~/.dsh/profiles/dsh-tui/cordis.patch.yml',
  copilot: '~/.copilot/settings.json',
  grok: '~/.grok/config.toml'
}
export const protocols: Record<ReviewAgent, ProviderProtocol[]> = {
  claude: ['anthropic'],
  opencode: ['openai-chat'],
  opencode2: ['openai-chat'],
  dsh: ['openai-chat'],
  copilot: ['openai-chat', 'openai-responses', 'anthropic'],
  grok: ['openai-chat', 'openai-responses', 'anthropic']
}

export const legacyProviderId = 'fa40bf52-2cbc-43d0-a4dd-e6663ce41526'
const alternateProviderId = 'cbcb7a23-031a-4569-9edc-b327c22631ee'
const anonymousId = '3eae192e-db69-46f6-a1f6-aa670805bb25'
const provider = (id: string, name: string, models: string[], key: string | null): ProviderSave => {
  const origin = `https://${id.slice(0, 8)}.gateway.example.test`
  return {
    id,
    name,
    key,
    endpoints: [
      { id: `${id}-chat`, protocol: 'openai-chat', baseUrl: `${origin}/v1`, models },
      { id: `${id}-messages`, protocol: 'anthropic', baseUrl: origin, models }
    ],
    catalog: models.map((model) => ({
      id: model,
      protocols: [
        { protocol: 'openai-chat', source: 'manual', enabled: true },
        { protocol: 'anthropic', source: 'manual', enabled: true }
      ]
    }))
  }
}
export const fixtureProviders = [
  provider(
    legacyProviderId,
    '团队网关',
    ['team-coder', 'team-fast', 'team-reasoner', 'team-reviewer', 'team-long-context-preview'],
    'sk-fixture-model-review-0001'
  ),
  provider(
    alternateProviderId,
    '备用网关',
    ['backup-coder', 'backup-fast'],
    'sk-fixture-model-review-0002'
  ),
  provider(anonymousId, '无需密钥的测试网关', ['local-coder'], null)
]

export const tiers = ['Haiku', 'Sonnet', 'Opus', 'Fable'].map((label) => ({
  id: label.toLowerCase(),
  label,
  command: `/model ${label.toLowerCase()}`,
  tierName: label
}))
export const roles = [
  ...tiers,
  { id: 'subagent', label: '子代理', defaultLabel: '由 Claude 自己挑选' },
  { id: 'classifier', label: '自动模式', defaultLabel: '由 Claude 自己挑选' },
  { id: 'advisor', label: '顾问', command: '/advisor', defaultLabel: '关闭顾问' }
]
export const defaultModel = '$default'
export const nativeDefault = '$auto'
export type Draft = {
  providerId: string
  modelKey: string
  mappings: Record<string, string>
  models: string[]
}
export type ReviewEndpoint = ProviderSummary['endpoints'][number]
export type Choice = { endpoint: ReviewEndpoint; model: string; key: string }
export type Files = Record<string, string>
export type Saved = { draft: Draft; files: Files; managesKey: boolean }
export const emptyDraft: Draft = { providerId: '', modelKey: '', mappings: {}, models: [] }
export const savedKey = (agent: ReviewAgent) => (agent === 'opencode2' ? 'opencode' : agent)
export const choiceKey = (endpoint: ReviewEndpoint, model: string) => `${endpoint.id}:${model}`
export const resolveMapping = (value: string | undefined, model: string) =>
  value === nativeDefault ? undefined : !value || value === defaultModel ? model : value

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
const secret = (tag: string) => `@@REVIEW_TOKEN:${tag}@@`
const originalEnv = {
  ANTHROPIC_AUTH_TOKEN: secret('existing-token'),
  ANTHROPIC_BASE_URL: 'https://current.example.test',
  ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku',
  ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet',
  ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus',
  ANTHROPIC_DEFAULT_FABLE_MODEL: 'claude-fable'
}
const existingModel = 'existing-lab-model'
const existingUrl = 'https://previous.example.test/v1'
const copilotRegistry = '~/.copilot/providers.json'

export function nativeFiles(
  agent: ReviewAgent,
  selected?: {
    provider: ProviderSummary
    choice: Choice
    draft: Draft
    legacy?: boolean
  },
  openCodeFormat: 'v1' | 'v2' = agent === 'opencode2' ? 'v2' : 'v1'
): Files {
  const path = paths[agent]
  const baseUrl = selected?.choice.endpoint.baseUrl
  const protocol = selected?.choice.endpoint.protocol
  const model = selected?.choice.model
  const key = selected?.provider.keyConfigured
    ? secret(
        selected.legacy
          ? 'old-key'
          : `${selected.provider.id}:${encodeURIComponent(JSON.stringify(selected.provider.keyHint))}`
      )
    : undefined
  const brand = selected?.provider.name
  const models = selected?.draft.models ?? []
  const wireId = (value: string) => `monica-review/${value}`
  const proposed = model ? wireId(model) : undefined
  if (agent === 'claude') {
    const env: Record<string, string | undefined> = { ...originalEnv }
    const config = {
      model: model ?? 'claude-sonnet',
      env,
      permissions: { allow: ['Read'] },
      advisorModel:
        selected && !selected.legacy
          ? resolveMapping(selected.draft.mappings.advisor ?? nativeDefault, model!)
          : 'claude-opus'
    }
    if (!selected || !model) {
      return { [path]: json(config) }
    }
    env.ANTHROPIC_BASE_URL = baseUrl
    if (key) {
      if (!selected.legacy) {
        env.ANTHROPIC_AUTH_TOKEN = key
      }
      env.ANTHROPIC_API_KEY = key
    }
    for (const { id } of tiers) {
      const mapped = resolveMapping(selected.draft.mappings[id], model)
      env[`ANTHROPIC_DEFAULT_${id.toUpperCase()}_MODEL`] = mapped
      if (id === 'haiku' && !selected.legacy) {
        env.ANTHROPIC_SMALL_FAST_MODEL = mapped
      }
    }
    if (selected.legacy) {
      return { [path]: json(config) }
    }
    const envEntries = Object.entries(env)
    const orderedRoles = {
      ANTHROPIC_SMALL_FAST_MODEL: env.ANTHROPIC_SMALL_FAST_MODEL,
      CLAUDE_CODE_AUTO_MODE_MODEL: resolveMapping(
        selected.draft.mappings.classifier ?? nativeDefault,
        model
      ),
      CLAUDE_CODE_SUBAGENT_MODEL: resolveMapping(
        selected.draft.mappings.subagent ?? nativeDefault,
        model
      )
    }
    const orderedFields = {
      ...orderedRoles,
      CLAUDE_CODE_AUTO_MODE_SERVER: orderedRoles.CLAUDE_CODE_AUTO_MODE_MODEL ? '0' : undefined
    }
    const sortedEnv = envEntries.filter(([key]) => !Object.hasOwn(orderedFields, key))
    for (const [key, value] of Object.entries(orderedFields).sort(([a], [b]) =>
      a.localeCompare(b)
    )) {
      if (value !== undefined) {
        sortedEnv.splice(
          claudeEnvInsertionIndex(
            key,
            sortedEnv.map(([name]) => name)
          ),
          0,
          [key, value]
        )
      }
    }
    config.env = Object.fromEntries(sortedEnv)
    const option = (id: string, label: string) => ({
      model: id,
      label: `${label} · ${brand}`,
      description: 'via monica'
    })
    const { model: defaultModelId, advisorModel, ...otherSettings } = config
    return {
      [path]: json({
        model: defaultModelId,
        advisorModel,
        modelPicker: {
          replaceBuiltInOptions: true,
          options: [
            ...models.map((id) => option(id, id)),
            ...tiers.map(({ id, tierName }) =>
              option(id, `${resolveMapping(selected.draft.mappings[id], model)}（${tierName}）`)
            )
          ]
        },
        ...otherSettings
      })
    }
  }
  if (agent === 'copilot') {
    return {
      [path]: json({ model: proposed ?? 'auto', reasoningEffort: 'medium' }),
      [copilotRegistry]: json({
        providers: [
          { name: 'existing', type: 'openai', baseUrl: existingUrl },
          ...(proposed
            ? [
                {
                  name: 'monica-review',
                  type: protocol === 'anthropic' ? 'anthropic' : 'openai',
                  baseUrl,
                  wireApi: protocol === 'openai-responses' ? 'responses' : undefined,
                  apiKey: key
                }
              ]
            : [])
        ],
        models: [
          { id: existingModel, provider: 'existing' },
          ...models.map((value) => ({
            id: wireId(value),
            provider: 'monica-review',
            wireModel: value
          }))
        ]
      })
    }
  }
  if (agent === 'grok') {
    const backend =
      protocol === 'anthropic'
        ? 'messages'
        : protocol === 'openai-responses'
          ? 'responses'
          : 'chat_completions'
    return {
      [path]: `${[
        `[models]\ndefault = ${JSON.stringify(proposed ?? 'grok-original')}\n\n[features]\ncampaigns = true`,
        `[model."${existingModel}"]\nmodel = "${existingModel}"\nbase_url = "${existingUrl}"`,
        ...models.map(
          (id) =>
            `[model.${JSON.stringify(wireId(id))}]\nmodel = ${JSON.stringify(id)}\nbase_url = ${JSON.stringify(baseUrl)}\napi_backend = "${backend}"\napi_key = "${key}"`
        )
      ].join('\n\n')}\n`
    }
  }
  if (agent === 'dsh') {
    const profile = `llm-pi-ai:\n  providers:\n    original:\n      baseURL: ${JSON.stringify(existingUrl)}\n`
    const original = `agent-default-model:\n  provider: original\n  model: deepseek-default\n${profile}`
    return {
      [path]: model
        ? `agent-default-model:\n  provider: monica-review\n  model: ${JSON.stringify(model)}\n${profile}    monica-review:\n      baseURL: ${JSON.stringify(baseUrl)}\n${key ? '      apiKeyEnv: MONICA_REVIEW\n' : ''}      models:\n        - ${JSON.stringify(model)}\n`
        : original
    }
  }
  const smallModel =
    model && selected ? resolveMapping(selected.draft.mappings.small, model) : undefined
  const registered = [
    ...new Set([model, smallModel, ...models].filter((value): value is string => Boolean(value)))
  ]
  const v2 = openCodeFormat === 'v2'
  const small = smallModel ? wireId(smallModel) : 'original/small'
  return {
    [path]: json({
      model: proposed ?? 'original/default',
      ...(v2 ? { agents: { title: { model: small } } } : { small_model: small }),
      instructions: ['AGENTS.md'],
      ...(selected
        ? {
            [v2 ? 'providers' : 'provider']: {
              'monica-review': {
                name: brand,
                [v2 ? 'settings' : 'options']: {
                  baseURL: baseUrl,
                  ...(key ? { apiKey: '{file:monica-model-credentials/review.key}' } : {})
                },
                models: Object.fromEntries(registered.map((id) => [id, { name: id }]))
              }
            }
          }
        : {})
    })
  }
}

export function reviewDiff(before: Files, after: Files) {
  return Object.keys({ ...before, ...after }).flatMap((path) => {
    const left = before[path] ?? ''
    const right = after[path] ?? ''
    if (left === right) {
      return []
    }
    return [
      {
        path,
        text: createTwoFilesPatch(path, path, left, right, '', '', { context: 3 }).replace(
          /@@REVIEW_TOKEN:[^@]+@@/gu,
          '••••'
        )
      }
    ]
  })
}

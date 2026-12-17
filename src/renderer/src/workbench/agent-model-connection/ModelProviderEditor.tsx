import { Eye, EyeOff } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SettingsSegmentedControl } from '@/components/settings/form-controls/SettingsFormControls'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  ModelIdSchema,
  prioritizeAutoModels,
  ProviderSaveSchema,
  ProviderProbeSchema,
  type ModelConnectionApi,
  type ModelConnectionResult,
  type ProviderProtocol,
  type ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'
import { modelConnectionCall } from './model-connection-data'
import {
  BUILT_IN_KEY_STATUS,
  CONNECTION_ERROR,
  FailureDetails,
  PROBE_ERROR,
  PROTOCOL_NAME,
  SettingField,
  type OperationFailure
} from './model-connection-ui'
import { endpointModels, providerDraft } from './provider-model-draft'
import { ProviderModelRow, type ModelProtocolFeedback } from './ProviderModelRow'

export function ModelProviderEditor({
  existing,
  ready,
  onCancel,
  onSaved
}: {
  existing: ProviderSummary | null
  ready: boolean
  onCancel(): void
  onSaved(provider: ProviderSummary): void
}): React.JSX.Element {
  const builtIn = existing?.builtIn
  const [name, setName] = useState(existing?.name ?? '')
  const [apiKey, setApiKey] = useState('')
  const [keyReady, setKeyReady] = useState(!existing || !!builtIn)
  const [keyVisible, setKeyVisible] = useState(false)
  const [draft, setDraft] = useState(() => providerDraft(existing))
  const [activeProtocol, setActiveProtocol] = useState<ProviderProtocol>(
    existing?.endpoints[0]?.protocol ?? 'anthropic'
  )
  const [manual, setManual] = useState('')
  const [feedback, setFeedback] = useState<Record<string, ModelProtocolFeedback>>({})
  const [listFeedback, setListFeedback] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<'probe' | 'save' | null>(null)
  const [validation, setValidation] = useState('')
  const [failure, setFailure] = useState<OperationFailure | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const fetchButton = useRef<HTMLButtonElement>(null)
  const operation = useRef(false)
  const providerId = existing?.id
  const providerRevision = existing?.revision
  useEffect(() => {
    if (builtIn || !providerId || !providerRevision) {
      return
    }
    let cancelled = false
    setKeyReady(false)
    setKeyVisible(false)
    void modelConnectionCall((api) =>
      api.readProviderKey({ id: providerId, expectedRevision: providerRevision })
    ).then((result) => {
      if (cancelled) {
        return
      }
      if (result.ok) {
        setApiKey(result.value)
        setKeyReady(true)
      } else {
        setFailure(result)
      }
    })
    return () => {
      cancelled = true
    }
  }, [builtIn, providerId, providerRevision])
  useLayoutEffect(() => {
    const firstControl = builtIn ? fetchButton.current : nameInput.current
    firstControl?.focus()
  }, [builtIn])

  function toggleModel(id: string, protocol: ProviderProtocol): void {
    setDraft((previous) => ({
      ...previous,
      catalog: previous.catalog.map((model) => {
        if (model.id !== id) {
          return model
        }
        const source = model.protocols.find((item) => item.protocol === protocol)
        return {
          ...model,
          protocols: source
            ? model.protocols.map((item) =>
                item.protocol === protocol ? { ...item, enabled: !item.enabled } : item
              )
            : [...model.protocols, { protocol, source: 'manual', enabled: true }]
        }
      })
    }))
    setValidation('')
  }

  async function probe(models?: string[]): Promise<void> {
    if (operation.current || !keyReady || models?.length === 0) {
      return
    }
    const configured = draft.endpoints.filter(
      (endpoint) => ProviderProbeSchema.shape.baseUrl.safeParse(endpoint.baseUrl).success
    )
    if (!configured.length) {
      setValidation('先填写至少一种协议的有效 Base URL。')
      return
    }
    operation.current = true
    setBusy('probe')
    const next = structuredClone(draft)
    const checks = { ...feedback }
    const messages = { ...listFeedback }
    const discoveredOrder = new Set<string>()
    const queue = configured.flatMap((endpoint) =>
      (models ?? [undefined]).map((model) => ({ endpoint, model }))
    )
    try {
      for (let start = 0; start < queue.length; start += 4) {
        const batch = await Promise.all(
          queue.slice(start, start + 4).map(async ({ endpoint, model }) => {
            const parsed = ProviderProbeSchema.safeParse({
              providerId: existing?.id,
              expectedRevision: existing?.revision,
              protocol: endpoint.protocol,
              baseUrl: endpoint.baseUrl,
              key: builtIn ? undefined : apiKey.trim() || null,
              model
            })
            return parsed.success
              ? {
                  endpoint,
                  model,
                  result: await modelConnectionCall((api) => api.probe(parsed.data))
                }
              : null
          })
        )
        for (const item of batch) {
          if (!item) {
            setValidation('核对 API 密钥和协议地址格式后重试。')
            continue
          }
          const { endpoint, model, result } = item
          const value = result.ok ? result.value : null
          const message = !result.ok
            ? CONNECTION_ERROR[result.code]
            : value?.kind === 'model-response'
              ? '模型已响应'
              : value?.kind === 'model-list'
                ? value.models.length
                  ? '已获取列表，模型响应尚未验证'
                  : '列表为空，可手填模型 ID'
                : builtIn && value?.kind === 'missing-key'
                  ? '测试需要建木 API 密钥。请在「初始设置 → 建木账户」确认登录后重试。'
                  : value
                    ? PROBE_ERROR[value.kind]
                    : '无法确认响应'
          if (model) {
            const success = value?.kind === 'model-response'
            checks[`${model}:${endpoint.protocol}`] = { success, message }
            if (success) {
              const item = next.catalog.find((item) => item.id === model)!
              const source = item.protocols.find((source) => source.protocol === endpoint.protocol)
              if (source) {
                source.enabled = true
              } else {
                item.protocols.push({ protocol: endpoint.protocol, source: 'test', enabled: true })
              }
            }
          } else {
            messages[endpoint.protocol] = message
            if (value?.kind === 'model-list') {
              for (const id of value.models) {
                discoveredOrder.add(id)
                let item = next.catalog.find((item) => item.id === id)
                if (!item && next.catalog.length < 500) {
                  item = { id, protocols: [] }
                  next.catalog.push(item)
                }
                if (
                  item &&
                  !item.protocols.some((source) => source.protocol === endpoint.protocol)
                ) {
                  item.protocols.push({
                    protocol: endpoint.protocol,
                    source: 'list',
                    enabled: false
                  })
                }
              }
            }
          }
        }
      }
      if (!models) {
        const byId = new Map(next.catalog.map((entry) => [entry.id, entry]))
        next.catalog = prioritizeAutoModels(
          [...new Set([...discoveredOrder, ...byId.keys()])].flatMap((id) => {
            const entry = byId.get(id)
            return entry ? [entry] : []
          }),
          ({ id }) => id
        )
      }
      setDraft(next)
      setFeedback(checks)
      setListFeedback(messages)
    } finally {
      operation.current = false
      setBusy(null)
    }
  }

  async function save(): Promise<void> {
    if (operation.current || !ready || !keyReady) {
      return
    }
    setValidation('')
    setFailure(null)
    if (draft.catalog.some((model) => !model.protocols.length)) {
      setValidation('每个模型至少记录一种协议来源；可测试或手动启用协议，也可移除未关联模型。')
      return
    }
    if (existing?.builtIn) {
      await persist((api) =>
        api.saveBuiltIn({
          id: existing.id,
          expectedRevision: existing.revision,
          catalog: draft.catalog
        })
      )
      return
    }
    if (
      existing &&
      new Set(existing.endpoints.map(({ protocol }) => protocol)).size !== existing.endpoints.length
    ) {
      setValidation(
        '原提供商同一协议有多个地址。为避免静默丢失原端点，本次未保存；先处理重复地址后再编辑。'
      )
      return
    }
    const endpoints = endpointModels(draft.endpoints, draft.catalog).filter(({ baseUrl }) =>
      baseUrl.trim()
    )
    if (!endpoints.length) {
      setValidation('至少填写一种协议的 Base URL，其他协议可留空。')
      return
    }
    const invalid = endpoints.find(
      (endpoint) =>
        !ProviderProbeSchema.shape.baseUrl.safeParse(endpoint.baseUrl).success ||
        !endpoint.models.length
    )
    if (invalid) {
      setActiveProtocol(invalid.protocol)
      setValidation(`${PROTOCOL_NAME[invalid.protocol]} 需要有效 Base URL 和至少一个来源模型。`)
      return
    }
    const parsed = ProviderSaveSchema.safeParse({
      id: existing?.id,
      expectedRevision: existing?.revision,
      name,
      endpoints,
      catalog: draft.catalog,
      key: apiKey.trim() || null
    })
    if (!parsed.success) {
      setValidation('核对提供商名称、密钥和协议地址格式后重试。')
      return
    }
    await persist((api) => api.save(parsed.data))
  }

  async function persist(
    run: (api: ModelConnectionApi) => Promise<ModelConnectionResult<ProviderSummary>>
  ): Promise<void> {
    operation.current = true
    setBusy('save')
    try {
      const result = await modelConnectionCall(run)
      if (result.ok) {
        setApiKey('')
        onSaved(result.value)
      } else {
        setFailure(result)
      }
    } finally {
      operation.current = false
      setBusy(null)
    }
  }

  const activeEndpoint = draft.endpoints.find(({ protocol }) => protocol === activeProtocol)!

  return (
    <form
      data-settings-row=""
      className="amc-stack amc-form"
      aria-busy={busy !== null}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <h4 className="amc-heading">{existing ? '编辑模型提供商' : '添加模型提供商'}</h4>
      <div className="amc-fields">
        <SettingField label="提供商名称">
          {(id) => (
            <Input
              ref={nameInput}
              id={id}
              required
              maxLength={120}
              disabled={busy !== null || !!builtIn}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          )}
        </SettingField>
        <SettingField label="API 密钥">
          {(id) => (
            <div className="amc-secret-field">
              <Input
                id={id}
                type={keyVisible ? 'text' : 'password'}
                adornment="trailing"
                autoComplete="new-password"
                spellCheck={false}
                maxLength={8192}
                disabled={busy !== null || !keyReady || !!builtIn}
                placeholder={
                  builtIn
                    ? BUILT_IN_KEY_STATUS[builtIn]
                    : keyReady
                      ? '留空则由智能体自行管理认证'
                      : '正在读取 API 密钥…'
                }
                value={apiKey}
                onChange={(event) => {
                  setApiKey(event.currentTarget.value)
                  setFeedback({})
                  setListFeedback({})
                }}
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    className="amc-secret-toggle"
                    disabled={busy !== null || !keyReady || !!builtIn}
                    aria-label={keyVisible ? '隐藏 API 密钥' : '显示 API 密钥'}
                    aria-pressed={keyVisible}
                    onClick={() => setKeyVisible((visible) => !visible)}
                  >
                    {keyVisible ? <EyeOff /> : <Eye />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent lang="zh">
                  {keyVisible ? '隐藏 API 密钥' : '显示 API 密钥'}
                </TooltipContent>
              </Tooltip>
            </div>
          )}
        </SettingField>
      </div>
      <SettingField label="Base URL">
        {(id) => (
          <>
            <div className="amc-protocol-tabs scrollbar-sleek">
              <SettingsSegmentedControl
                ariaLabel="提供商 API 协议"
                value={activeProtocol}
                onChange={setActiveProtocol}
                equalWidth
                options={draft.endpoints.map(({ protocol }) => ({
                  value: protocol,
                  label: PROTOCOL_NAME[protocol],
                  disabled: busy !== null
                }))}
              />
            </div>
            <Input
              id={id}
              type="url"
              maxLength={2048}
              disabled={busy !== null || !!builtIn}
              placeholder="留空表示未配置此协议"
              value={activeEndpoint.baseUrl}
              onChange={(event) => {
                const baseUrl = event.currentTarget.value
                setDraft((previous) => ({
                  ...previous,
                  endpoints: previous.endpoints.map((item) =>
                    item.id === activeEndpoint.id ? { ...item, baseUrl } : item
                  )
                }))
                setFeedback((previous) =>
                  Object.fromEntries(
                    Object.entries(previous).filter(([key]) => !key.endsWith(`:${activeProtocol}`))
                  )
                )
                setListFeedback((previous) => ({ ...previous, [activeProtocol]: '' }))
                setValidation('')
              }}
            />
          </>
        )}
      </SettingField>
      <div className="amc-provider-row">
        <h4 className="amc-heading">提供商模型</h4>
        <div className="amc-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null || !keyReady || !draft.catalog.length}
            onClick={() => void probe(draft.catalog.map(({ id }) => id))}
          >
            测试模型
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null || !keyReady}
            ref={fetchButton}
            onClick={() => void probe()}
          >
            获取模型
          </Button>
        </div>
      </div>
      {Object.entries(listFeedback)
        .filter(([, message]) => message)
        .map(([protocol, message]) => (
          <p key={protocol} className="amc-note" role="status">
            {PROTOCOL_NAME[protocol as ProviderProtocol]}：{message}
          </p>
        ))}
      {!draft.catalog.length && (
        <p className="amc-note">获取提供商模型列表，或手填模型 ID 后启用协议。</p>
      )}
      {draft.catalog.map((model) => (
        <ProviderModelRow
          key={model.id}
          model={model}
          endpoints={draft.endpoints}
          feedback={feedback}
          busy={busy !== null || !keyReady}
          onToggle={(protocol) => toggleModel(model.id, protocol)}
          onTest={() => void probe([model.id])}
          onRemove={() => {
            setDraft((previous) => ({
              ...previous,
              catalog: previous.catalog.filter((item) => item.id !== model.id)
            }))
            setFeedback((previous) =>
              Object.fromEntries(
                Object.entries(previous).filter(
                  ([key]) =>
                    !draft.endpoints.some(({ protocol }) => key === `${model.id}:${protocol}`)
                )
              )
            )
            setValidation('')
          }}
        />
      ))}
      <SettingField label="模型 ID">
        {(id) => (
          <div className="amc-model-entry">
            <Input
              id={id}
              placeholder="手填模型 ID"
              maxLength={256}
              disabled={busy !== null}
              value={manual}
              onChange={(event) => setManual(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  addModel()
                }
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null || draft.catalog.length >= 500}
              onClick={addModel}
            >
              添加模型
            </Button>
          </div>
        )}
      </SettingField>
      {validation && (
        <p role="alert" className="amc-error">
          {validation}
        </p>
      )}
      {failure && <FailureDetails failure={failure} />}
      <div className="amc-actions amc-form-actions">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy !== null}
          onClick={onCancel}
        >
          取消
        </Button>
        <Button type="submit" size="sm" disabled={busy !== null || !ready || !keyReady}>
          {busy === 'save' ? '正在保存…' : '保存提供商'}
        </Button>
      </div>
    </form>
  )

  function addModel(): void {
    const parsed = ModelIdSchema.safeParse(manual)
    if (!parsed.success || draft.catalog.length >= 500) {
      setValidation('输入有效的模型 ID；提供商最多保留 500 个模型。')
      return
    }
    if (!draft.catalog.some((item) => item.id === parsed.data)) {
      setDraft((previous) => ({
        ...previous,
        catalog: [...previous.catalog, { id: parsed.data, protocols: [] }]
      }))
    }
    setManual('')
    setValidation('')
  }
}

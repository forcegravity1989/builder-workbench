import { Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { SettingsSegmentedControl } from '@/components/settings/form-controls/SettingsFormControls'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import {
  ModelIdSchema,
  ProviderSaveSchema,
  ProviderProbeSchema,
  type ModelConnectionApi,
  type ModelConnectionResult,
  type PreparedProviderKey,
  type ProviderProbe,
  type ProviderProbeResult,
  type ProviderProtocol,
  type ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'
import { maskProviderKey } from '../../../../shared/workbench/provider-key-mask'
import { modelConnectionCall } from './model-connection-data'
import {
  CONNECTION_ERROR,
  FailureDetails,
  PROBE_ERROR,
  PROTOCOL_NAME,
  SettingField,
  type OperationFailure
} from './model-connection-ui'
import { endpointModels, mergeDiscoveredModels, providerDraft } from './provider-model-draft'
import { useProviderModelTests, type ModelTestRequest } from './use-provider-model-tests'
import { ProviderFieldAction, ProviderKeyField } from './ProviderKeyField'
import { ProviderModelRow, type ModelProtocolFeedback } from './ProviderModelRow'
import { ProviderRemoveButton } from './ProviderSettingsRow'
import { ProviderIconField } from './ProviderIconField'

export function ModelProviderEditor({
  existing,
  builtInSummary,
  preparedKey,
  keyRefreshing,
  ready,
  onCancel,
  onSaved,
  onCloseAutoFocus,
  onRemove,
  removeBlocked
}: {
  existing: ProviderSummary | null
  builtInSummary: ProviderSummary | undefined
  preparedKey: PreparedProviderKey | null
  keyRefreshing?: 'cached'
  ready: boolean
  onCancel(): void
  onSaved(provider: ProviderSummary): void
  onCloseAutoFocus(event: Event): void
  onRemove?(opener: HTMLButtonElement): void
  removeBlocked?: boolean
}): React.JSX.Element {
  const builtIn = existing?.builtIn
  const [name, setName] = useState(existing?.name ?? '')
  const [icon, setIcon] = useState(existing?.icon)
  const [apiKey, setApiKey] = useState(() => (builtIn ? '' : (preparedKey?.key ?? '')))
  const [draft, setDraft] = useState(() => providerDraft(existing))
  const [activeProtocol, setActiveProtocol] = useState<ProviderProtocol>(
    existing?.endpoints[0]?.protocol ?? 'anthropic'
  )
  const [manual, setManual] = useState('')
  const [feedback, setFeedback] = useState<Record<string, ModelProtocolFeedback>>({})
  const tests = useProviderModelTests()
  const [busy, setBusy] = useState<'probe' | 'save' | null>(null)
  const [validation, setValidation] = useState('')
  const [failure, setFailure] = useState<OperationFailure | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const operation = useRef(false)
  const saved = useRef(false)
  const currentBuiltIn = ready && builtInSummary?.revision === existing?.revision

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

  function probeInputs(models: (string | undefined)[]): ProviderProbe[] | null {
    const endpoints = draft.endpoints.filter(
      (endpoint) => ProviderProbeSchema.shape.baseUrl.safeParse(endpoint.baseUrl).success
    )
    if (!endpoints.length) {
      setValidation('先填写至少一种协议的有效 Base URL')
      return null
    }
    const inputs = endpoints.flatMap(({ protocol, baseUrl }) =>
      models.map((model) =>
        ProviderProbeSchema.safeParse({
          providerId: existing?.id,
          expectedRevision: existing?.revision,
          protocol,
          baseUrl,
          key: builtIn ? undefined : apiKey.trim() || null,
          model
        })
      )
    )
    if (inputs.some((input) => !input.success)) {
      setValidation('核对 API 密钥和协议地址格式后重试')
      return null
    }
    setValidation('')
    return inputs.flatMap((input) => (input.success ? [input.data] : []))
  }

  function probeFailure(result: ModelConnectionResult<ProviderProbeResult>): string {
    if (!result.ok) {
      return CONNECTION_ERROR[result.code]
    }
    const { kind } = result.value
    if (kind === 'model-response') {
      return '模型已响应'
    }
    if (kind === 'model-list') {
      return '端点返回模型列表'
    }
    if (builtIn && kind === 'missing-key') {
      return '测试需要建木 API 密钥。请在提供商列表使用 W3 授权。'
    }
    if (builtIn && kind === 'auth') {
      return '模型认证失败。在提供商列表右键选择「重新读取」，更新密钥后再试'
    }
    return PROBE_ERROR[kind]
  }

  function applyTest(
    { model, protocol }: ModelTestRequest,
    result: ModelConnectionResult<ProviderProbeResult>
  ): void {
    const success = result.ok && result.value.kind === 'model-response'
    setFeedback((previous) => ({
      ...previous,
      [`${model}:${protocol}`]: { success, message: probeFailure(result) }
    }))
    if (success) {
      setDraft((previous) => ({
        ...previous,
        catalog: previous.catalog.map((item) => {
          if (item.id !== model) {
            return item
          }
          const protocols = item.protocols.some((source) => source.protocol === protocol)
            ? item.protocols.map((source) =>
                source.protocol === protocol ? { ...source, enabled: true } : source
              )
            : [...item.protocols, { protocol, source: 'test' as const, enabled: true }]
          return { ...item, protocols }
        })
      }))
    }
  }

  function testModels(singleModel?: string): void {
    if (operation.current || tests.isRunning() || !draft.catalog.length) {
      return
    }
    const inputs = probeInputs(singleModel ? [singleModel] : draft.catalog.map(({ id }) => id))
    if (inputs) {
      const requests = inputs.filter(
        (input): input is ModelTestRequest => input.model !== undefined
      )
      void tests.start(requests, singleModel, applyTest, () =>
        toast.error('无法开始模型测试，请重试')
      )
    }
  }

  async function discoverModels(): Promise<void> {
    if (operation.current || tests.isRunning()) {
      return
    }
    const inputs = probeInputs([undefined])
    if (!inputs) {
      return
    }
    operation.current = true
    setBusy('probe')
    try {
      const results = await Promise.all(
        inputs.map(async (input) => ({
          protocol: input.protocol,
          result: await modelConnectionCall((api) => api.probe(input))
        }))
      )
      const discoveries = results.flatMap(({ protocol, result }) =>
        result.ok && result.value.kind === 'model-list'
          ? [{ protocol, models: result.value.models }]
          : []
      )
      setDraft((previous) => ({
        ...previous,
        catalog: mergeDiscoveredModels(previous.catalog, discoveries)
      }))
      const failures = results.filter(
        ({ result }) => !result.ok || result.value.kind !== 'model-list'
      )
      if (failures.length) {
        toast.error(
          failures.length === results.length ? '未能获取模型列表' : '部分模型列表未获取',
          {
            description: failures
              .map(({ protocol, result }) => `${PROTOCOL_NAME[protocol]}：${probeFailure(result)}`)
              .join('；')
          }
        )
      }
    } finally {
      operation.current = false
      setBusy(null)
    }
  }

  async function save(): Promise<void> {
    if (operation.current || tests.isRunning() || !ready) {
      return
    }
    setValidation('')
    setFailure(null)
    if (draft.catalog.some((model) => !model.protocols.length)) {
      setValidation('每个模型至少记录一种协议来源；可测试或手动启用协议，也可移除未关联模型')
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
        '原提供商同一协议有多个地址。为避免静默丢失原端点，本次未保存；先处理重复地址后再编辑'
      )
      return
    }
    const endpoints = endpointModels(draft.endpoints, draft.catalog).filter(({ baseUrl }) =>
      baseUrl.trim()
    )
    if (!endpoints.length) {
      setValidation('至少填写一种协议的 Base URL，其他协议可留空')
      return
    }
    const invalid = endpoints.find(
      (endpoint) => !ProviderProbeSchema.shape.baseUrl.safeParse(endpoint.baseUrl).success
    )
    if (invalid) {
      setActiveProtocol(invalid.protocol)
      setValidation(`${PROTOCOL_NAME[invalid.protocol]} 需要有效 Base URL`)
      return
    }
    const parsed = ProviderSaveSchema.safeParse({
      id: existing?.id,
      expectedRevision: existing?.revision,
      name,
      endpoints,
      catalog: draft.catalog,
      icon,
      key: apiKey.trim() || null
    })
    if (!parsed.success) {
      setValidation('核对提供商名称、密钥和协议地址格式后重试')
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
        saved.current = true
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
  const testing = tests.progress
  const batchTesting = testing !== null && testing.singleModel === undefined

  function cancelEditor(): void {
    if (!operation.current) {
      tests.stop()
      onCancel()
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && cancelEditor()}>
      <DialogContent
        size="form"
        lang="zh"
        aria-describedby={undefined}
        busy={busy !== null}
        className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-[640px]"
        onInteractOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          if (saved.current) {
            event.preventDefault()
          } else {
            onCloseAutoFocus(event)
          }
        }}
        onOpenAutoFocus={(event) => {
          const first = builtIn ? title.current : nameInput.current
          if (first) {
            event.preventDefault()
            first.focus({ preventScroll: true })
          }
        }}
      >
        {testing && (
          <div
            className="amc-test-progress"
            role="progressbar"
            aria-label="模型测试进度"
            aria-valuemin={0}
            aria-valuenow={testing.completed}
            aria-valuemax={testing.total}
            aria-valuetext={`${testing.completed} / ${testing.total} 项已完成`}
          >
            <span style={{ transform: `scaleX(${testing.completed / testing.total})` }} />
          </div>
        )}
        <form
          className="amc-editor-form"
          aria-busy={busy !== null}
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <DialogHeader>
            <DialogTitle ref={title} tabIndex={-1}>
              {existing ? '编辑模型提供商' : '添加模型提供商'}
            </DialogTitle>
          </DialogHeader>
          <div className="amc-editor-body scrollbar-sleek">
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
                    disabled={busy !== null || testing !== null || !!builtIn}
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
                          Object.entries(previous).filter(
                            ([key]) => !key.endsWith(`:${activeProtocol}`)
                          )
                        )
                      )
                      setValidation('')
                    }}
                  />
                </>
              )}
            </SettingField>
            <ProviderKeyField
              builtIn={builtIn ? (builtInSummary ?? existing ?? undefined) : undefined}
              prepared={builtIn && !currentBuiltIn ? null : preparedKey}
              refreshing={currentBuiltIn ? keyRefreshing : undefined}
              busy={busy !== null}
              lockEditing={testing !== null}
              customKey={apiKey}
              customHint={
                preparedKey?.key === apiKey ? preparedKey.keyHint : maskProviderKey(apiKey.trim())
              }
              onChange={(value) => {
                setApiKey(value)
                setFeedback({})
              }}
            />
            {!builtIn && (
              <ProviderIconField
                value={icon}
                onChange={setIcon}
                name={name}
                endpoints={draft.endpoints}
                activeProtocol={activeProtocol}
                disabled={busy !== null}
              />
            )}
            <div className="amc-provider-row">
              <h4 className="amc-heading">提供商模型</h4>
              <div className="amc-actions">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={
                    !batchTesting && (busy !== null || testing !== null || !draft.catalog.length)
                  }
                  onClick={() => (batchTesting ? tests.stop() : testModels())}
                >
                  {batchTesting ? '停止测试' : '测试模型'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy !== null || testing !== null}
                  onClick={() => void discoverModels()}
                >
                  获取模型
                </Button>
              </div>
            </div>
            {!draft.catalog.length && (
              <p className="amc-note">获取模型列表，或手填模型 ID 后启用协议</p>
            )}
            {draft.catalog.length > 0 && (
              <div
                role="region"
                aria-label="模型列表"
                tabIndex={0}
                className="amc-model-list scrollbar-sleek"
              >
                {draft.catalog.map((model) => (
                  <ProviderModelRow
                    key={model.id}
                    model={model}
                    endpoints={draft.endpoints}
                    feedback={feedback}
                    busy={busy !== null}
                    testing={testing !== null}
                    testActive={testing?.singleModel === model.id}
                    modelLocked={testing?.targets.has(model.id) ?? false}
                    onToggle={(protocol) => toggleModel(model.id, protocol)}
                    onTest={() =>
                      testing?.singleModel === model.id ? tests.stop() : testModels(model.id)
                    }
                    onRemove={() => {
                      setDraft((previous) => ({
                        ...previous,
                        catalog: previous.catalog.filter((item) => item.id !== model.id)
                      }))
                      setFeedback((previous) =>
                        Object.fromEntries(
                          Object.entries(previous).filter(
                            ([key]) =>
                              !draft.endpoints.some(
                                ({ protocol }) => key === `${model.id}:${protocol}`
                              )
                          )
                        )
                      )
                      setValidation('')
                    }}
                  />
                ))}
              </div>
            )}
            <Separator />
            <div className="amc-input-with-action">
              <Input
                aria-label="模型 ID"
                variant="code"
                placeholder="手动输入模型 ID"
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
              <ProviderFieldAction
                label="添加模型"
                disabled={busy !== null || draft.catalog.length >= 500}
                onClick={addModel}
              >
                <Plus />
              </ProviderFieldAction>
            </div>
            {validation && (
              <p role="alert" className="amc-error">
                {validation}
              </p>
            )}
            {failure && <FailureDetails failure={failure} />}
          </div>
          <DialogFooter
            className="flex-none"
            start={
              onRemove ? (
                <ProviderRemoveButton
                  inUse={removeBlocked}
                  disabled={busy !== null || testing !== null || !ready}
                  onRemove={onRemove}
                />
              ) : undefined
            }
          >
            <DialogCancel>取消</DialogCancel>
            <Button type="submit" size="sm" disabled={busy !== null || testing !== null || !ready}>
              {busy === 'save' ? '正在保存…' : '保存'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )

  function addModel(): void {
    const parsed = ModelIdSchema.safeParse(manual)
    if (!parsed.success || draft.catalog.length >= 500) {
      setValidation('输入有效的模型 ID；提供商最多保留 500 个模型')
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

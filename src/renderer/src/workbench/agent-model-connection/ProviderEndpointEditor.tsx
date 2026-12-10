import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  ModelIdSchema,
  ProviderProbeSchema,
  ProviderProtocolSchema,
  type ModelConnectionResult,
  type ProviderEndpoint,
  type ProviderProbe,
  type ProviderProbeResult
} from '../../../../shared/workbench/agent-model-connection'
import {
  CONNECTION_ERROR,
  ModelSettingSelect,
  PROBE_ERROR,
  PROTOCOL_NAME,
  SettingField
} from './model-connection-ui'

const MODEL_LIMIT = 500
const protocolOptions = ProviderProtocolSchema.options.map((value) => ({
  value,
  label: PROTOCOL_NAME[value]
}))

type Feedback = { error: boolean; message: string }
type Checks = { keyRevision: number; list: Feedback | null; models: Map<string, Feedback> }

function emptyChecks(keyRevision: number): Checks {
  return { keyRevision, list: null, models: new Map() }
}

export function ProviderEndpointEditor({
  endpoint,
  index,
  existing,
  apiKey,
  keyRevision,
  busy,
  onChange,
  onRemove,
  onProbe
}: {
  endpoint: ProviderEndpoint
  index: number
  existing: { id: string; revision: number } | null
  apiKey: string
  keyRevision: number
  busy: boolean
  onChange: (endpoint: ProviderEndpoint) => void
  onRemove?: () => void
  onProbe: (probe: ProviderProbe) => Promise<ModelConnectionResult<ProviderProbeResult>>
}): React.JSX.Element {
  const [picked, setPicked] = useState(endpoint.models[0] ?? '')
  const [manual, setManual] = useState('')
  const [modelInputError, setModelInputError] = useState(false)
  const [checks, setChecks] = useState(() => emptyChecks(keyRevision))
  const [checking, setChecking] = useState<'list' | 'model' | null>(null)
  const manualId = useId()
  const currentChecks = checks.keyRevision === keyRevision ? checks : emptyChecks(keyRevision)
  const selected = endpoint.models.includes(picked) ? picked : ''
  const result = selected ? currentChecks.models.get(selected) : undefined

  function updateEndpoint(patch: Partial<ProviderEndpoint>): void {
    setChecks(emptyChecks(keyRevision))
    onChange({ ...endpoint, ...patch })
  }

  function addModel(): void {
    const model = ModelIdSchema.safeParse(manual)
    if (!model.success) {
      setModelInputError(true)
      return
    }
    if (!endpoint.models.includes(model.data)) {
      onChange({ ...endpoint, models: [...endpoint.models, model.data] })
    }
    setPicked(model.data)
    setManual('')
    setModelInputError(false)
  }

  function removeModel(): void {
    const models = endpoint.models.filter((model) => model !== selected)
    const remaining = new Map(currentChecks.models)
    remaining.delete(selected)
    setChecks({ ...currentChecks, models: remaining })
    setPicked(models[0] ?? '')
    onChange({ ...endpoint, models })
  }

  async function check(model?: string): Promise<void> {
    const publish = (feedback: Feedback): void => {
      if (model) {
        setChecks({
          ...currentChecks,
          models: new Map(currentChecks.models).set(model, feedback)
        })
      } else {
        setChecks({ ...currentChecks, list: feedback })
      }
    }
    const parsed = ProviderProbeSchema.safeParse({
      providerId: existing?.id,
      expectedRevision: existing?.revision,
      protocol: endpoint.protocol,
      baseUrl: endpoint.baseUrl,
      key: apiKey.trim() || undefined,
      model
    })
    if (!parsed.success) {
      publish({ error: true, message: '核对端点地址和 API 密钥的格式后重试。' })
      return
    }
    if (!parsed.data.key && !existing) {
      publish({ error: true, message: '先填写 API 密钥，再发送测试请求。' })
      return
    }
    setChecking(model ? 'model' : 'list')
    const response = await onProbe(parsed.data)
    setChecking(null)
    if (!response.ok) {
      publish({ error: true, message: CONNECTION_ERROR[response.code] })
      return
    }
    const value = response.value
    if (value.kind === 'model-response') {
      publish({ error: false, message: '模型已响应。' })
    } else if (value.kind === 'model-list') {
      const fetched = value.models.flatMap((id) => {
        const valid = ModelIdSchema.safeParse(id)
        return valid.success ? [valid.data] : []
      })
      if (fetched.length === 0) {
        publish({ error: true, message: PROBE_ERROR['no-list'] })
        return
      }
      const merged = [...new Set([...endpoint.models, ...fetched])]
      const models = merged.slice(0, MODEL_LIMIT)
      onChange({ ...endpoint, models })
      if (!selected) {
        setPicked(models[0] ?? '')
      }
      publish({
        error: false,
        message:
          merged.length > MODEL_LIMIT
            ? `已获取模型列表，端点最多保留 ${MODEL_LIMIT} 个模型。`
            : '已获取模型列表。要验证模型是否响应，使用「测试模型」。'
      })
    } else {
      publish({ error: true, message: PROBE_ERROR[value.kind] })
    }
  }

  return (
    <fieldset className="amc-stack amc-endpoint" disabled={busy}>
      <legend className="amc-heading">端点 {index + 1}</legend>
      <div className="amc-fields">
        <SettingField label="API 协议">
          {(id) => (
            <ModelSettingSelect
              id={id}
              options={protocolOptions}
              value={endpoint.protocol}
              disabled={busy}
              onChange={(value) =>
                updateEndpoint({ protocol: ProviderProtocolSchema.parse(value) })
              }
            />
          )}
        </SettingField>
        <SettingField label="端点地址">
          {(id) => (
            <Input
              id={id}
              type="url"
              maxLength={2048}
              required
              value={endpoint.baseUrl}
              placeholder="https://gateway.example.com/v1"
              onChange={(event) => updateEndpoint({ baseUrl: event.currentTarget.value })}
            />
          )}
        </SettingField>
      </div>
      <div className="amc-actions">
        <Button type="button" variant="outline" size="sm" onClick={() => void check()}>
          {checking === 'list' ? '正在获取…' : '获取模型'}
        </Button>
        {onRemove && (
          <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
            移除端点
          </Button>
        )}
      </div>
      {currentChecks.list && <ProbeFeedback feedback={currentChecks.list} />}
      <div className="amc-stack">
        <div className="amc-inline">
          <Input
            id={manualId}
            aria-label={`端点 ${index + 1} 的手填模型 ID`}
            aria-invalid={modelInputError}
            placeholder="手填模型 ID"
            maxLength={256}
            value={manual}
            onChange={(event) => {
              setManual(event.currentTarget.value)
              setModelInputError(false)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                if (endpoint.models.length < MODEL_LIMIT) {
                  addModel()
                }
              }
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={endpoint.models.length >= MODEL_LIMIT}
            onClick={addModel}
          >
            添加模型
          </Button>
        </div>
        {modelInputError && (
          <p role="alert" className="amc-error">
            输入有效的模型 ID。
          </p>
        )}
        {endpoint.models.length >= MODEL_LIMIT && (
          <p className="amc-note">此端点已达模型数量上限。移除不用的模型后可继续添加。</p>
        )}
        <SettingField label="端点模型">
          {(id) => (
            <ModelSettingSelect
              id={id}
              options={endpoint.models.map((value) => ({ value, label: value }))}
              value={selected}
              placeholder={endpoint.models.length ? '选择模型' : '获取模型列表或手填模型 ID'}
              disabled={busy || endpoint.models.length === 0}
              onChange={setPicked}
            />
          )}
        </SettingField>
        <div className="amc-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!selected}
            onClick={() => void check(selected)}
          >
            {checking === 'model' ? '正在测试…' : '测试模型'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!selected}
            onClick={removeModel}
          >
            移除模型
          </Button>
        </div>
        <p className="amc-note">
          获取列表与测试请求都发送到此端点填写的地址。
          {endpoint.protocol === 'anthropic' &&
            ' 这里使用 x-api-key 测试；Claude Code 网关的 Bearer 认证需从新会话另行验证。'}
        </p>
        {selected && (
          <ProbeFeedback
            feedback={
              checking === 'model'
                ? { error: false, message: '正在向端点发送测试请求…' }
                : (result ?? { error: false, message: '模型尚未测试。' })
            }
          />
        )}
      </div>
    </fieldset>
  )
}

function ProbeFeedback({ feedback }: { feedback: Feedback }): React.JSX.Element {
  return (
    <p
      className={feedback.error ? 'amc-error' : 'amc-note'}
      role={feedback.error ? 'alert' : 'status'}
    >
      {feedback.message}
    </p>
  )
}

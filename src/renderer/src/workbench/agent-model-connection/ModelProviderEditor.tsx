import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  ProviderSaveSchema,
  type ModelConnectionResult,
  type ProviderEndpoint,
  type ProviderProbe,
  type ProviderProbeResult,
  type ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'
import { modelConnectionCall } from './model-connection-data'
import { FailureDetails, SettingField, type OperationFailure } from './model-connection-ui'
import { ProviderEndpointEditor } from './ProviderEndpointEditor'

const ENDPOINT_LIMIT = 12

function newEndpoint(): ProviderEndpoint {
  return { id: crypto.randomUUID(), baseUrl: '', protocol: 'anthropic', models: [] }
}

export function ModelProviderEditor({
  existing,
  ready,
  onCancel,
  onSaved
}: {
  existing: ProviderSummary | null
  ready: boolean
  onCancel: () => void
  onSaved: (provider: ProviderSummary) => void
}): React.JSX.Element {
  const [name, setName] = useState(existing?.name ?? '')
  const [apiKey, setApiKey] = useState('')
  const [keyRevision, setKeyRevision] = useState(0)
  const [endpoints, setEndpoints] = useState<ProviderEndpoint[]>(() =>
    existing ? existing.endpoints : [newEndpoint()]
  )
  const [busy, setBusy] = useState<'probe' | 'save' | null>(null)
  const [validation, setValidation] = useState('')
  const [failure, setFailure] = useState<OperationFailure | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const operation = useRef(false)
  useLayoutEffect(() => {
    nameInput.current?.focus()
  }, [])

  async function probe(input: ProviderProbe): Promise<ModelConnectionResult<ProviderProbeResult>> {
    if (operation.current) {
      return { ok: false, code: 'unknown' }
    }
    operation.current = true
    setBusy('probe')
    const result = await modelConnectionCall((api) => api.probe(input))
    operation.current = false
    setBusy(null)
    return result
  }

  async function save(): Promise<void> {
    if (operation.current || !ready) {
      return
    }
    setValidation('')
    setFailure(null)
    if (!name.trim() || (!apiKey.trim() && !existing)) {
      setValidation('填写供应商名称和 API 密钥。')
      return
    }
    if (endpoints.some((endpoint) => endpoint.models.length === 0)) {
      setValidation('每个端点至少需要一个模型。获取模型列表或手填模型 ID 后再保存。')
      return
    }
    const input = ProviderSaveSchema.safeParse({
      id: existing?.id,
      expectedRevision: existing?.revision,
      name,
      endpoints,
      key: apiKey.trim() || undefined
    })
    if (!input.success) {
      setValidation(
        '端点地址须使用 HTTP 或 HTTPS，不能含凭据、查询参数或片段；API 密钥不能含空格。'
      )
      return
    }
    operation.current = true
    setBusy('save')
    const result = await modelConnectionCall((api) => api.save(input.data))
    operation.current = false
    setBusy(null)
    if (result.ok) {
      setApiKey('')
      onSaved(result.value)
    } else {
      setFailure(result)
    }
  }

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
      <h4 className="amc-heading">{existing ? '编辑模型供应商' : '添加模型供应商'}</h4>
      <div className="amc-fields">
        <SettingField label="供应商名称">
          {(id) => (
            <Input
              ref={nameInput}
              id={id}
              required
              maxLength={120}
              disabled={busy !== null}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          )}
        </SettingField>
        <SettingField label="API 密钥">
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              required={!existing}
              maxLength={8192}
              disabled={busy !== null}
              placeholder={existing ? '留空保留当前密钥' : '输入此供应商的 API 密钥'}
              value={apiKey}
              onChange={(event) => {
                setApiKey(event.currentTarget.value)
                setKeyRevision((previous) => previous + 1)
              }}
            />
          )}
        </SettingField>
      </div>
      {existing && <p className="amc-note">保存供应商的修改不会改变任何已应用的接入。</p>}
      {endpoints.map((endpoint, index) => (
        <ProviderEndpointEditor
          key={endpoint.id}
          endpoint={endpoint}
          index={index}
          existing={existing}
          apiKey={apiKey}
          keyRevision={keyRevision}
          busy={busy !== null}
          onProbe={probe}
          onChange={(changed) =>
            setEndpoints((previous) =>
              previous.map((entry) => (entry.id === changed.id ? changed : entry))
            )
          }
          onRemove={
            endpoints.length > 1
              ? () =>
                  setEndpoints((previous) => previous.filter((entry) => entry.id !== endpoint.id))
              : undefined
          }
        />
      ))}
      <div className="amc-actions">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy !== null || endpoints.length >= ENDPOINT_LIMIT}
          onClick={() => setEndpoints((previous) => [...previous, newEndpoint()])}
        >
          添加端点
        </Button>
      </div>
      {validation && (
        <p role="alert" className="amc-error">
          {validation}
        </p>
      )}
      {failure &&
        (failure.code === 'conflict' ? (
          <p role="alert" className="amc-error">
            供应商已在其他窗口修改。你的草稿仍在；取消后重新打开以核对最新设置。
          </p>
        ) : (
          <FailureDetails failure={failure} />
        ))}
      <div className="amc-actions amc-form-actions">
        <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" size="sm" disabled={busy !== null || !ready}>
          {busy === 'save' ? '正在保存…' : '保存供应商'}
        </Button>
      </div>
    </form>
  )
}

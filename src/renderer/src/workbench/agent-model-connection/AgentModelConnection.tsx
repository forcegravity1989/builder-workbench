import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { openAppHttpLinkFromAnchor } from '@/lib/browser/navigation/app-http-link-open'
import {
  isOpenCodeModelConnectionAgent,
  isOpenCodeModelConnectionId,
  type ModelConnectionAgent,
  type ModelConnectionInspection,
  type ModelConnectionPreview,
  type ModelConnectionSummary,
  type ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import {
  listenForModelConnectionFocus,
  modelConnectionCall,
  notifyModelConnectionChange,
  useModelConnectionOverview
} from './model-connection-data'
import {
  FailureDetails,
  modelConnectionRestartHint,
  ModelSettingSelect,
  NATIVE_UNAVAILABLE,
  PROTOCOL_NAME,
  SettingField,
  type OperationFailure
} from './model-connection-ui'
import { ModelConnectionPreviewDialog, type PreviewTarget } from './ModelConnectionPreviewDialog'
import { openModelProviderSettings } from './settings-integration'

type ReadyInspection = Extract<ModelConnectionInspection, { kind: 'ready' }>
type Draft = { providerId: string; option: string }

function choices(
  provider: ProviderSummary,
  inspection: ReadyInspection,
  agent: ModelConnectionAgent
) {
  const allowedModels = inspection.models ? new Set(inspection.models) : null
  const isOpenCode = isOpenCodeModelConnectionAgent(agent)
  return provider.endpoints.flatMap((endpoint) =>
    inspection.protocols.includes(endpoint.protocol)
      ? endpoint.models
          .filter(
            (model) =>
              (!allowedModels || allowedModels.has(model)) &&
              (!isOpenCode || isOpenCodeModelConnectionId(model))
          )
          .map((model) => ({
            endpoint,
            model,
            value: choiceKey(endpoint.id, model),
            label: model,
            description: `${PROTOCOL_NAME[endpoint.protocol]} · ${endpoint.baseUrl}`
          }))
      : []
  )
}

function choiceKey(endpointId: string, model: string): string {
  return `${endpointId}:${model}`
}

export function AgentModelConnection({
  agent,
  settings,
  command,
  usesChat,
  enabled,
  homepageUrl,
  refreshDetection
}: {
  agent: ModelConnectionAgent
  settings: GlobalSettings
  command: string
  usesChat: boolean
  enabled: boolean
  homepageUrl: string
  refreshDetection: () => void
}): React.JSX.Element {
  const { data, phase, refresh } = useModelConnectionOverview()
  const inspectionRequest = useRef({ generation: 0 })
  const [inspectionRead, setInspectionRead] = useState<{
    settings: GlobalSettings
    result: ModelConnectionInspection
  } | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null)
  const [readbackFailure, setReadbackFailure] = useState<OperationFailure | null>(null)
  const recordNativeFailure = useCallback((failure: OperationFailure): void => {
    if (failure.code === 'unknown' || failure.code === 'conflict') {
      setReadbackFailure(failure)
    }
  }, [])
  const clearNativeFailure = useCallback(() => setReadbackFailure(null), [])
  const readInspection = useCallback(async () => {
    const request = ++inspectionRequest.current.generation
    setInspectionRead(null)
    if (usesChat) {
      return
    }
    const result = await modelConnectionCall((api) => api.inspect(agent))
    if (request === inspectionRequest.current.generation) {
      setInspectionRead({
        settings,
        result: result.ok ? result.value : { kind: 'unavailable', reason: 'unknown' }
      })
    }
  }, [agent, settings, usesChat])
  useEffect(() => {
    const requestState = inspectionRequest.current
    const stopFocusRead = listenForModelConnectionFocus(() => void readInspection())
    void readInspection()
    return () => {
      requestState.generation++
      stopFocusRead()
    }
  }, [readInspection])

  const inspection: ModelConnectionInspection | null = usesChat
    ? { kind: 'unavailable', reason: 'chat' }
    : inspectionRead?.settings === settings
      ? inspectionRead.result
      : null
  const active = data?.connections.find((connection) => connection.agent === agent)
  const issue = data?.connectionIssues[agent]
  const ready = inspection?.kind === 'ready'
  const environmentCredential = ready ? inspection.environmentCredential : undefined
  const reading = phase === 'loading' || !inspection
  const pathChanged = Boolean(ready && active && active.path !== inspection.path)
  const canApply =
    enabled &&
    ready &&
    phase === 'ready' &&
    (!issue || issue === 'credential') &&
    !readbackFailure &&
    !pathChanged
  const canDisconnect =
    Boolean(active) && phase === 'ready' && issue !== 'unknown' && !readbackFailure
  const selectedProvider = draft?.providerId ?? active?.providerId ?? ''
  const selectedOption = draft?.option ?? (active ? choiceKey(active.endpointId, active.model) : '')
  const compatible = ready
    ? (data?.providers ?? []).flatMap((provider) => {
        const available = choices(provider, inspection, agent)
        return available.length ? [{ provider, available }] : []
      })
    : []
  const selected = compatible.find(({ provider }) => provider.id === selectedProvider)
  const selectedChoice = selected?.available.find((option) => option.value === selectedOption)
  const activeProvider = compatible.find(({ provider }) => provider.id === active?.providerId)
  const currentChoiceExists = activeProvider?.available.some(
    ({ endpoint, model }) => endpoint.id === active?.endpointId && model === active.model
  )
  const hasUpdate = Boolean(
    active &&
    activeProvider &&
    currentChoiceExists &&
    activeProvider.provider.revision > active.appliedRevision
  )
  const sameChoice =
    active &&
    selected?.provider.id === active.providerId &&
    selectedChoice?.endpoint.id === active.endpointId &&
    selectedChoice.model === active.model
  const applyingUpdate = Boolean(hasUpdate && sameChoice)

  async function reread(): Promise<void> {
    const [result] = await Promise.all([refresh(), readInspection()])
    if (result.ok && !result.value.connectionIssues[agent]) {
      setReadbackFailure(null)
    }
  }

  async function onCommitted(preview: ModelConnectionPreview): Promise<boolean> {
    notifyModelConnectionChange(refresh)
    const result = await refresh()
    if (!result.ok || result.value.connectionIssues[agent]) {
      setReadbackFailure({ ok: false, code: 'unknown', path: preview.path })
      return false
    }
    const readback = result.value.connections.find((item) => item.agent === agent)
    const confirmed =
      preview.action === 'disconnect' ? !readback : sameConnection(readback, preview.selection)
    if (!confirmed) {
      setReadbackFailure({ ok: false, code: 'unknown', path: preview.path })
      return false
    }
    setReadbackFailure(null)
    setDraft(null)
    const disconnected = preview.action === 'disconnect'
    const message = disconnected ? '已解除接入。保留原有登录和无关设置。' : '已应用到原生配置。'
    const nextStep =
      modelConnectionRestartHint(agent) ?? (disconnected ? '' : '新建会话后使用所选模型。')
    toast.success(message + nextStep)
    return true
  }

  return (
    <section lang="zh" className="amc-stack amc-panel" aria-label="模型接入">
      <h4 className="amc-heading">模型接入</h4>
      {reading && (
        <p role="status" className="amc-note">
          正在读取模型接入和本机 CLI 配置…
        </p>
      )}
      <ConnectionStatus
        active={active}
        unknown={
          phase === 'unknown' ||
          issue === 'unknown' ||
          (inspection?.kind === 'unavailable' && inspection.reason === 'unknown') ||
          readbackFailure?.code === 'unknown'
        }
        conflict={issue === 'conflict' || readbackFailure?.code === 'conflict'}
        credentialChanged={issue === 'credential'}
        current={phase === 'ready' && ready && !pathChanged}
        enabled={enabled}
      />
      {pathChanged && active && (
        <p className="amc-note">
          当前 CLI 读取另一份配置。可先解除上次接入的配置：
          <code className="amc-literal">{active.path}</code>。
        </p>
      )}
      {!enabled && (
        <p className="amc-note">此智能体在 Monica 中已停用。启用后可以接入或更新模型。</p>
      )}
      {environmentCredential && (
        <p className="amc-note">
          此 CLI 从用户环境变量 <code className="amc-literal">{environmentCredential.name}</code>{' '}
          读取密钥，Monica 不会修改它。
          {active
            ? ' 更换共享密钥前，请先解除接入。'
            : !environmentCredential.available &&
              ' 尚未确认 Monica 与外部 CLI 读取同一变量。更新用户环境变量后，重新打开终端与 Monica。'}
        </p>
      )}
      {inspection?.kind === 'unavailable' && (
        <div className="amc-stack">
          <p className="amc-note">{NATIVE_UNAVAILABLE[inspection.reason]}</p>
          {inspection.reason === 'not-installed' && (
            <div className="amc-actions">
              {homepageUrl && (
                <Button asChild size="sm" variant="outline">
                  <a
                    href={homepageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={openAppHttpLinkFromAnchor}
                  >
                    查看安装方式
                  </a>
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  refreshDetection()
                  void reread()
                }}
              >
                重新检测
              </Button>
            </div>
          )}
        </div>
      )}
      {!reading &&
        (active ||
          phase === 'unknown' ||
          issue ||
          readbackFailure ||
          (inspection?.kind === 'unavailable' &&
            inspection.reason !== 'chat' &&
            inspection.reason !== 'unsupported-platform' &&
            inspection.reason !== 'not-installed')) && (
          <div className="amc-stack">
            {readbackFailure && <FailureDetails failure={readbackFailure} />}
            <div className="amc-actions">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  refreshDetection()
                  void reread()
                }}
              >
                重新读取配置
              </Button>
            </div>
          </div>
        )}
      {ready && phase === 'ready' && active && !currentChoiceExists && (
        <p className="amc-note">
          原端点或模型已不在兼容列表。原配置不会自动更换；要更换，请重新选择端点模型。
        </p>
      )}
      {ready && phase === 'ready' && hasUpdate && !pathChanged && issue !== 'credential' && (
        <p className="amc-note">供应商已保存更新。应用前仍使用上一次的设置。</p>
      )}
      {ready && phase === 'ready' && compatible.length === 0 && (
        <div className="amc-stack">
          <p className="amc-note">
            没有可用的兼容端点模型。此 CLI 支持：
            {inspection.protocols.map((protocol) => PROTOCOL_NAME[protocol]).join('、')}。
          </p>
          <div className="amc-actions">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!enabled}
              onClick={() => openModelProviderSettings(agent)}
            >
              去添加模型供应商
            </Button>
          </div>
        </div>
      )}
      {ready && compatible.length > 0 && (
        <div className="amc-fields">
          <SettingField label="供应商">
            {(id) => (
              <ModelSettingSelect
                id={id}
                options={compatible.map(({ provider }) => ({
                  value: provider.id,
                  label: provider.name
                }))}
                value={selected?.provider.id ?? ''}
                placeholder="选择供应商"
                disabled={!canApply}
                onChange={(providerId) =>
                  setDraft({
                    providerId,
                    option:
                      providerId === active?.providerId && currentChoiceExists
                        ? choiceKey(active.endpointId, active.model)
                        : ''
                  })
                }
              />
            )}
          </SettingField>
          <SettingField label="模型及端点">
            {(id) => (
              <ModelSettingSelect
                id={id}
                options={selected?.available ?? []}
                value={selectedChoice?.value ?? ''}
                placeholder="选择端点模型"
                disabled={!canApply || !selected}
                onChange={(option) => setDraft({ providerId: selectedProvider, option })}
              />
            )}
          </SettingField>
          {selectedChoice && <p className="amc-note">{selectedChoice.description}</p>}
        </div>
      )}
      {(compatible.length > 0 || active) && (
        <div className="amc-actions">
          {compatible.length > 0 && (
            <Button
              type="button"
              size="sm"
              disabled={!canApply || !selectedChoice || Boolean(sameChoice && !hasUpdate)}
              onClick={(event) => {
                if (canApply && selected && selectedChoice) {
                  setPreviewTarget({
                    input: {
                      agent,
                      action: 'apply',
                      selection: {
                        providerId: selected.provider.id,
                        endpointId: selectedChoice.endpoint.id,
                        model: selectedChoice.model
                      }
                    },
                    update: applyingUpdate,
                    opener: event.currentTarget
                  })
                }
              }}
            >
              {applyingUpdate ? '应用更新' : active ? '预览更换' : '预览接入'}
            </Button>
          )}
          {active && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!canDisconnect}
              onClick={(event) =>
                setPreviewTarget({
                  input: { agent, action: 'disconnect' },
                  update: false,
                  opener: event.currentTarget
                })
              }
            >
              解除接入
            </Button>
          )}
        </div>
      )}
      {previewTarget && (
        <ModelConnectionPreviewDialog
          target={previewTarget}
          command={command}
          allowApply={enabled && ready && !pathChanged}
          unavailableReason={inspection?.kind === 'unavailable' ? inspection.reason : undefined}
          onClose={() => setPreviewTarget(null)}
          onCommitted={onCommitted}
          onNativeFailure={recordNativeFailure}
          onPreviewRead={clearNativeFailure}
        />
      )}
    </section>
  )
}

function sameConnection(
  left: ModelConnectionSummary | undefined,
  right: ModelConnectionSummary
): boolean {
  return (
    !!left &&
    left.providerId === right.providerId &&
    left.endpointId === right.endpointId &&
    left.model === right.model &&
    left.protocol === right.protocol &&
    left.baseUrl === right.baseUrl &&
    left.appliedRevision === right.appliedRevision &&
    left.path === right.path
  )
}

function ConnectionStatus({
  active,
  current,
  enabled,
  unknown,
  conflict,
  credentialChanged
}: {
  active: ModelConnectionSummary | undefined
  current: boolean
  enabled: boolean
  unknown: boolean
  conflict: boolean
  credentialChanged: boolean
}): React.JSX.Element | null {
  const applied = current && !unknown && !conflict && !credentialChanged
  if (!active && !unknown && !conflict && !current) {
    return null
  }
  return (
    <div className="amc-stack" role="status">
      {conflict ? (
        <p className="amc-error">原生配置有冲突，无法确认当前生效的模型。</p>
      ) : credentialChanged ? (
        <p className="amc-error">
          当前 CLI 凭据与上次接入不一致。核对凭据后重新读取，或预览应用已保存的新密钥。
        </p>
      ) : unknown ? (
        <p className="amc-error">无法读回原生配置，生效状态未知。</p>
      ) : null}
      {active ? (
        <>
          <p className="amc-heading">
            {applied ? '已应用到原生配置' : '上次读到的接入'}：{active.providerName} /{' '}
            {active.model}
          </p>
          <p className="amc-note">
            {PROTOCOL_NAME[active.protocol]} · <code className="amc-literal">{active.baseUrl}</code>
          </p>
          {applied && (
            <p className="amc-note">
              {!enabled
                ? '停用不会恢复原生配置。读取此配置的外部 CLI 新会话仍会使用已应用的模型。'
                : (modelConnectionRestartHint(active.agent) ??
                  '对读取此配置的本机 CLI 新会话生效，已打开的会话不变。')}
            </p>
          )}
        </>
      ) : current && !unknown && !conflict ? (
        <p className="amc-note">尚未接入。当前使用智能体的原生配置。</p>
      ) : null}
    </div>
  )
}

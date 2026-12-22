import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { AgentRowMeta } from '@/components/settings/agents/launch/AgentRowMeta'
import { Switch } from '@/components/ui/switch'
import {
  isOpenCodeModelConnectionAgent,
  isOpenCodeModelConnectionId,
  isProviderModelEnabled,
  prioritizeAutoModels,
  type ModelConnectionAgent,
  type ModelConnectionInspection,
  type ModelConnectionPreview,
  type ModelConnectionSummary,
  type ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import {
  listenForModelConnectionRefresh,
  modelConnectionCall,
  notifyModelConnectionChange,
  useModelConnectionOverview
} from './model-connection-data'
import {
  CONNECTION_ERROR,
  ModelSettingSelect,
  ProviderIcon,
  SettingField,
  type OperationFailure
} from './model-connection-ui'
import { ModelConnectionSkeleton } from './ModelConnectionSkeletons'
import { ModelConnectionPreviewDialog, type PreviewTarget } from './ModelConnectionPreviewDialog'
import { useAgentConnectionDraft, type AgentConnectionDraft } from './agent-connection-draft'
import {
  AgentConnectionDetails,
  connectionDetailFields,
  connectionDetailMappings
} from './AgentConnectionDetails'

const choiceKey = (endpointId: string, model: string) => `${endpointId}:${model}`
function choices(
  provider: ProviderSummary,
  inspection: Extract<ModelConnectionInspection, { kind: 'ready' }>,
  agent: ModelConnectionAgent
) {
  const available = provider.endpoints.flatMap((endpoint) =>
    inspection.protocols.includes(endpoint.protocol)
      ? endpoint.models
          .filter(
            (model) =>
              isProviderModelEnabled(provider, endpoint, model) &&
              (!isOpenCodeModelConnectionAgent(agent) || isOpenCodeModelConnectionId(model))
          )
          .map((model) => ({
            endpoint,
            model,
            value: choiceKey(endpoint.id, model),
            label: model,
            protocol: endpoint.protocol
          }))
      : []
  )
  return prioritizeAutoModels(available, ({ model }) => model)
}

export function AgentModelConnection({
  agent,
  settings
}: {
  agent: ModelConnectionAgent
  settings: GlobalSettings
}): React.JSX.Element {
  const { data, phase, refresh } = useModelConnectionOverview()
  const generation = useRef({ value: 0 })
  const connectionSwitch = useRef<HTMLButtonElement>(null)
  const automaticWrite = useRef(false)
  const [saving, setSaving] = useState(false)
  const [checkingInspection, setCheckingInspection] = useState(true)
  const [inspectionRead, setInspectionRead] = useState<{
    settings: GlobalSettings
    result: ModelConnectionInspection
  } | null>(null)
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null)
  const [readbackFailure, setReadbackFailure] = useState<OperationFailure | null>(null)
  const recordNativeFailure = useCallback((failure: OperationFailure) => {
    if (failure.code === 'unknown' || failure.code === 'conflict') {
      setReadbackFailure(failure)
    }
  }, [])
  const clearNativeFailure = useCallback(() => setReadbackFailure(null), [])
  const readInspection = useCallback(async () => {
    const request = ++generation.current.value
    setCheckingInspection(true)
    const result = await modelConnectionCall((api) => api.inspect(agent))
    if (request === generation.current.value) {
      setInspectionRead({
        settings,
        result: result.ok ? result.value : { kind: 'unavailable', reason: 'unknown' }
      })
      setCheckingInspection(false)
    }
  }, [agent, settings])
  const reread = useCallback(async (): Promise<void> => {
    const [result] = await Promise.all([refresh(), readInspection()])
    if (result.ok) {
      const connection = result.value.connections.find(
        (item) =>
          item.agent === agent ||
          (isOpenCodeModelConnectionAgent(agent) && isOpenCodeModelConnectionAgent(item.agent))
      )
      if (!result.value.connectionIssues[connection?.agent ?? agent]) {
        setReadbackFailure(null)
      }
    }
  }, [agent, readInspection, refresh])
  useEffect(() => {
    const requestState = generation.current
    const stop = listenForModelConnectionRefresh(() => void reread())
    void readInspection()
    return () => {
      requestState.value++
      stop()
    }
  }, [readInspection, reread])
  const inspectionLoading = checkingInspection || inspectionRead?.settings !== settings
  const inspection = inspectionRead?.result ?? null
  const showSkeleton = (phase === 'loading' && !data) || (inspectionLoading && !inspection)
  const ready = inspection?.kind === 'ready' ? inspection : null
  const active = data?.connections.find(
    (item) =>
      item.agent === agent ||
      (isOpenCodeModelConnectionAgent(agent) &&
        isOpenCodeModelConnectionAgent(item.agent) &&
        (!ready || item.path === ready.path))
  )
  const issue = data?.connectionIssues[active?.agent ?? agent]
  const pathChanged = Boolean(ready && active && active.path !== ready.path)
  const canApply =
    !!ready &&
    !inspectionLoading &&
    phase === 'ready' &&
    (!issue || issue === 'credential') &&
    !readbackFailure &&
    !pathChanged
  const cache = useAgentConnectionDraft(
    `${isOpenCodeModelConnectionAgent(agent) ? 'opencode' : agent}:${ready?.path ?? active?.path ?? 'pending'}`
  )
  const draft = cache.draft ?? {
    providerId: active?.providerId ?? '',
    option: active ? choiceKey(active.endpointId, active.model) : '',
    mappings: active?.mappings ?? {},
    detailsOpen: false
  }
  const state = { ...draft, mappings: connectionDetailMappings(agent, draft.mappings) }
  const compatible = ready
    ? (data?.providers ?? []).flatMap((provider) => {
        const available = choices(provider, ready, agent)
        return available.length ? [{ provider, available }] : []
      })
    : []
  const selected = compatible.find(({ provider }) => provider.id === state.providerId)
  const selectedChoice = selected?.available.find(({ value }) => value === state.option)
  const detailModels =
    selected && selectedChoice
      ? selected.available
          .filter(({ endpoint }) => endpoint.id === selectedChoice.endpoint.id)
          .map(({ model, protocol }) => ({ value: model, label: model, protocol }))
      : []
  const invalidMappings = connectionDetailFields(agent).some(
    ({ id }) =>
      state.mappings[id] &&
      state.mappings[id] !== '$default' &&
      !detailModels.some(({ value }) => value === state.mappings[id])
  )
  const canDisconnect =
    !!ready &&
    !inspectionLoading &&
    phase === 'ready' &&
    issue !== 'unknown' &&
    !readbackFailure &&
    !pathChanged

  function previewApply(opener: HTMLButtonElement): void {
    if (!selected || !selectedChoice || !canApply || invalidMappings) {
      return
    }
    setPreviewTarget({
      input: {
        agent,
        action: 'apply',
        selection: {
          providerId: selected.provider.id,
          endpointId: selectedChoice.endpoint.id,
          model: selectedChoice.model,
          mappings: state.mappings
        }
      },
      update: !!active,
      opener
    })
  }

  async function onCommitted(preview: ModelConnectionPreview, resetDraft = true): Promise<boolean> {
    notifyModelConnectionChange(refresh)
    const result = await refresh()
    const readback = result.ok
      ? result.value.connections.find(
          (item) =>
            item.path === preview.path &&
            (item.agent === agent ||
              (isOpenCodeModelConnectionAgent(agent) && isOpenCodeModelConnectionAgent(item.agent)))
        )
      : undefined
    if (
      !result.ok ||
      result.value.connectionIssues[readback?.agent ?? agent] ||
      (preview.action === 'disconnect' ? !!readback : !sameConnection(readback, preview.selection))
    ) {
      setReadbackFailure({ ok: false, code: 'unknown', path: preview.path })
      return false
    }
    setReadbackFailure(null)
    if (resetDraft) {
      cache.update(null)
    }
    toast.success(preview.action === 'disconnect' ? '已解除接入' : '已接入')
    return true
  }

  async function updateDraft(next: AgentConnectionDraft): Promise<void> {
    if (automaticWrite.current) {
      return
    }
    cache.update(next)
    if (!active || !canApply || previewTarget) {
      return
    }
    const provider = compatible.find(({ provider }) => provider.id === next.providerId)
    const choice = provider?.available.find(({ value }) => value === next.option)
    if (
      !provider ||
      !choice ||
      connectionDetailFields(agent).some(
        ({ id }) =>
          next.mappings[id] &&
          next.mappings[id] !== '$default' &&
          !provider.available.some(
            (item) => item.endpoint.id === choice.endpoint.id && item.model === next.mappings[id]
          )
      )
    ) {
      return
    }
    const selection = {
      providerId: provider.provider.id,
      endpointId: choice.endpoint.id,
      model: choice.model,
      mappings: next.mappings
    }
    if ((active.managesKey !== false) !== (provider.provider.keyConfigured !== false)) {
      const opener = connectionSwitch.current
      if (opener) {
        setPreviewTarget({ input: { agent, action: 'apply', selection }, update: true, opener })
      }
      return
    }
    automaticWrite.current = true
    setSaving(true)
    try {
      const preview = await modelConnectionCall((api) =>
        api.preview({ agent, action: 'apply', automatic: true, selection })
      )
      const result = preview.ok
        ? await modelConnectionCall((api) => api.commit({ token: preview.value.token }))
        : preview
      if (!result.ok) {
        recordNativeFailure(result)
        toast.error(CONNECTION_ERROR[result.code])
      } else if (preview.ok && !(await onCommitted(preview.value, false))) {
        toast.error('无法确认接入结果，点击「已安装」右侧的刷新按钮后重试。')
      }
    } finally {
      automaticWrite.current = false
      setSaving(false)
    }
  }

  return (
    <section lang="zh" className="amc-stack amc-panel" aria-label="模型接入">
      <div className="min-w-0">
        <div className="amc-panel-heading">
          <p role="heading" aria-level={4} className="text-xs font-medium leading-none">
            模型接入
          </p>
          <div className="amc-actions ml-auto flex-nowrap">
            {showSkeleton ? (
              <span aria-hidden="true" className="amc-skeleton h-4 w-7" />
            ) : (
              <Switch
                ref={connectionSwitch}
                aria-label="模型接入"
                checked={!!active}
                disabled={
                  saving ||
                  !!previewTarget ||
                  (active ? !canDisconnect : !canApply || !selectedChoice || invalidMappings)
                }
                onCheckedChange={(checked) => {
                  const opener = connectionSwitch.current
                  if (!opener) {
                    return
                  }
                  if (checked) {
                    previewApply(opener)
                  } else if (active && canDisconnect) {
                    setPreviewTarget({
                      input: { agent, action: 'disconnect' },
                      update: false,
                      opener
                    })
                  }
                }}
              />
            )}
          </div>
        </div>
        {!showSkeleton && (ready?.path ?? active?.path) && (
          <AgentRowMeta>{ready?.path ?? active?.path}</AgentRowMeta>
        )}
      </div>
      {showSkeleton && <ModelConnectionSkeleton />}
      {!showSkeleton && ready && compatible.length > 0 && (
        <div className="amc-fields">
          <SettingField label="提供商" labelVariant="agent">
            {(id) => (
              <ModelSettingSelect
                id={id}
                options={[
                  ...compatible.map(({ provider }) => ({
                    value: provider.id,
                    label: provider.name,
                    icon: <ProviderIcon builtIn={!!provider.builtIn} />
                  })),
                  ...(state.providerId && !selected
                    ? [{ value: state.providerId, label: '原提供商当前不可用' }]
                    : [])
                ]}
                value={state.providerId}
                placeholder="选择提供商"
                disabled={!canApply || saving}
                onChange={(providerId) => {
                  const first = compatible.find(({ provider }) => provider.id === providerId)
                    ?.available[0]
                  void updateDraft({ ...state, providerId, option: first?.value ?? '' })
                }}
              />
            )}
          </SettingField>
          <SettingField label="默认模型" labelVariant="agent">
            {(id) => (
              <ModelSettingSelect
                id={id}
                options={[
                  ...(selected?.available ?? []),
                  ...(state.option && !selectedChoice
                    ? [{ value: state.option, label: '原协议模型当前不可用，重新选择' }]
                    : [])
                ]}
                value={state.option}
                placeholder="选择默认模型"
                disabled={!canApply || saving || !selected}
                onChange={(option) => void updateDraft({ ...state, option })}
              />
            )}
          </SettingField>
          <AgentConnectionDetails
            agent={agent}
            mappings={state.mappings}
            models={detailModels}
            open={state.detailsOpen}
            disabled={!canApply || saving}
            onOpenChange={(detailsOpen) => cache.update({ ...state, detailsOpen })}
            onChange={(mappings) => void updateDraft({ ...state, mappings })}
          />
        </div>
      )}
      {previewTarget && (
        <ModelConnectionPreviewDialog
          target={previewTarget}
          allowApply={!!ready && !inspectionLoading && phase === 'ready' && !pathChanged}
          onClose={() => {
            if (previewTarget.update) {
              cache.update(null)
            }
            setPreviewTarget(null)
          }}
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
    left.path === right.path &&
    JSON.stringify(left.mappings ?? {}) === JSON.stringify(right.mappings ?? {})
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { FileDiff } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { AgentRowMeta } from '@/components/settings/agents/launch/AgentRowMeta'
import { Switch } from '@/components/ui/switch'
import {
  isOpenCodeModelConnectionAgent,
  isOpenCodeModelConnectionId,
  isProviderModelEnabled,
  prioritizeAutoModels,
  supportsConnectionModelList,
  type ModelConnectionAgent,
  type ModelConnectionMappings,
  type ModelConnectionSelection,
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
  AGENT_NAME,
  CONNECTION_ERROR,
  ModelSettingSelect,
  SavedProviderIcon,
  SettingField,
  type OperationFailure
} from './model-connection-ui'
import { ModelConnectionSkeleton } from './ModelConnectionSkeletons'
import { ModelConnectionPreviewDialog, type PreviewTarget } from './ModelConnectionPreviewDialog'
import { ModelConnectionReviewDialog, type ReviewTarget } from './ModelConnectionReviewDialog'
import { useAgentConnectionDraft, type AgentConnectionDraft } from './agent-connection-draft'
import {
  AgentConnectionDetails,
  connectionDetailFields,
  connectionDetailMappings,
  requiredConnectionModels
} from './AgentConnectionDetails'

let startupMigrationReported = false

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
  const [reviewTarget, setReviewTarget] = useState<ReviewTarget | null>(null)
  useEffect(() => {
    if (agent === 'claude' && data?.startupMigrationFailed && !startupMigrationReported) {
      startupMigrationReported = true
      toast.error('未能更新旧版接入。重新读取配置后再试。')
    }
  }, [agent, data?.startupMigrationFailed])
  const [readbackFailure, setReadbackFailure] = useState<OperationFailure | null>(null)
  const recordNativeFailure = useCallback((failure: OperationFailure) => {
    if (failure.code === 'unknown' || failure.code === 'conflict') {
      setReadbackFailure(failure)
    }
  }, [])
  const clearNativeFailure = useCallback(() => setReadbackFailure(null), [])
  const readInspection = useCallback(
    async (refreshNative = false) => {
      const request = ++generation.current.value
      setCheckingInspection(true)
      const result = await modelConnectionCall((api) => api.inspect(agent, refreshNative))
      if (request === generation.current.value) {
        setInspectionRead({
          settings,
          result: result.ok ? result.value : { kind: 'unavailable', reason: 'unknown' }
        })
        setCheckingInspection(false)
      }
    },
    [agent, settings]
  )
  const reread = useCallback(async (): Promise<void> => {
    const [result] = await Promise.all([refresh(), readInspection(true)])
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
    models: active?.models,
    detailsOpen: false
  }
  const fields = connectionDetailFields(agent, ready?.version ?? '')
  const hasModelList = ready ? supportsConnectionModelList(agent, ready.version) : false
  const compatible = ready
    ? (data?.providers ?? []).flatMap((provider) => {
        const available = choices(provider, ready, agent)
        return available.length ? [{ provider, available }] : []
      })
    : []
  const selected = compatible.find(({ provider }) => provider.id === draft.providerId)
  const selectedChoice = selected?.available.find(({ value }) => value === draft.option)
  const missingGrokKey = agent === 'grok' && selected && !selected.provider.keyConfigured
  const endpoint = selected?.provider.endpoints.find(({ id }) => draft.option.startsWith(`${id}:`))
  const detailModels = (selected?.available ?? [])
    .filter((choice) => choice.endpoint.id === endpoint?.id)
    .map(({ model, protocol }) => ({ value: model, label: model, protocol }))
  const availableIds = detailModels.map(({ value }) => value)
  const state = {
    ...draft,
    mappings: connectionDetailMappings(fields, draft.mappings),
    models: hasModelList ? (draft.models ?? availableIds) : undefined
  }
  const selection: ModelConnectionSelection | undefined =
    canApply &&
    selected &&
    selectedChoice &&
    !missingGrokKey &&
    validSelectionOptions(state, availableIds)
      ? {
          providerId: selected.provider.id,
          endpointId: selectedChoice.endpoint.id,
          model: selectedChoice.model,
          mappings: state.mappings,
          models: state.models
        }
      : undefined
  const canDisconnect =
    !!ready &&
    !inspectionLoading &&
    phase === 'ready' &&
    issue !== 'unknown' &&
    !readbackFailure &&
    !pathChanged

  function previewApply(opener: HTMLButtonElement): void {
    if (!selection) {
      return
    }
    setPreviewTarget({
      input: { agent, action: 'apply', selection },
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
    const provider = compatible.find(({ provider }) => provider.id === next.providerId)
    const choice = provider?.available.find(({ value }) => value === next.option)
    const available = (provider?.available ?? [])
      .filter((item) => item.endpoint.id === choice?.endpoint.id)
      .map((item) => item.model)
    const models =
      hasModelList && choice
        ? [
            ...new Set([
              ...(next.models ?? available),
              ...requiredConnectionModels(agent, choice.model, next.mappings).keys()
            ])
          ]
        : undefined
    cache.update({ ...next, models })
    if (
      !active ||
      !canApply ||
      previewTarget ||
      reviewTarget ||
      !provider ||
      !choice ||
      (agent === 'grok' && !provider.provider.keyConfigured) ||
      !validSelectionOptions({ ...next, models }, available)
    ) {
      return
    }
    const selection = {
      providerId: provider.provider.id,
      endpointId: choice.endpoint.id,
      model: choice.model,
      mappings: next.mappings,
      models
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
            {!showSkeleton && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    aria-label={`预览 ${AGENT_NAME[agent]} 配置差异`}
                    disabled={
                      saving ||
                      !!previewTarget ||
                      !!reviewTarget ||
                      (active ? !canDisconnect : !selection)
                    }
                    onClick={(event) =>
                      setReviewTarget({
                        input: { agent, selection: active ? undefined : selection },
                        opener: event.currentTarget
                      })
                    }
                  >
                    <FileDiff />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">预览配置差异</TooltipContent>
              </Tooltip>
            )}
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
                  (active ? !canDisconnect : !selection) ||
                  !!reviewTarget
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
                    icon: <SavedProviderIcon provider={provider} />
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
                  void updateDraft({
                    ...state,
                    providerId,
                    option: first?.value ?? '',
                    models: undefined
                  })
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
                onChange={(option) =>
                  void updateDraft({
                    ...state,
                    option,
                    models:
                      endpoint && option.startsWith(`${endpoint.id}:`) ? state.models : undefined
                  })
                }
              />
            )}
          </SettingField>
          {missingGrokKey && (
            <p className="text-xs text-muted-foreground">
              Grok Build 需要此提供商的 API 密钥。请在提供商设置中补充，或选择其他提供商。
            </p>
          )}
          <AgentConnectionDetails
            agent={agent}
            fields={fields}
            mappings={state.mappings}
            models={detailModels}
            defaultModel={selectedChoice?.model}
            modelList={state.models}
            open={state.detailsOpen}
            disabled={!canApply || saving}
            onOpenChange={(detailsOpen) => cache.update({ ...state, detailsOpen })}
            onChange={(mappings) => void updateDraft({ ...state, mappings })}
            onModelListChange={(models) => void updateDraft({ ...state, models })}
          />
        </div>
      )}
      {reviewTarget && (
        <ModelConnectionReviewDialog target={reviewTarget} onClose={() => setReviewTarget(null)} />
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

function validSelectionOptions(
  { mappings, models }: { mappings: ModelConnectionMappings; models?: string[] },
  available: string[]
): boolean {
  return (
    Object.values(mappings).every(
      (value) => value === '$auto' || value === '$default' || available.includes(value)
    ) && !models?.some((id) => !available.includes(id))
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
    JSON.stringify(left.models ?? []) === JSON.stringify(right.models ?? []) &&
    JSON.stringify(left.mappings ?? {}) === JSON.stringify(right.mappings ?? {})
  )
}

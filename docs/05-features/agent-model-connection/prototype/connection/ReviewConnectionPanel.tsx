import { useEffect, useRef, useState } from 'react'
import { ChevronDown, FileDiff } from 'lucide-react'
import { toast } from 'sonner'
import { AgentChoiceMenu } from '@/components/agent/launch-settings/AgentChoiceMenu'
import { AgentRowMeta } from '@/components/settings/agents/launch/AgentRowMeta'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ModelConnectionSkeleton } from '@/workbench/agent-model-connection/ModelConnectionSkeletons'
import {
  listenForModelConnectionRefresh,
  useModelConnectionOverview
} from '@/workbench/agent-model-connection/model-connection-data'
import {
  ModelSettingSelect,
  ProviderIcon,
  SettingField
} from '@/workbench/agent-model-connection/model-connection-ui'
import {
  isProviderModelEnabled,
  prioritizeAutoModels,
  type ProviderSummary
} from '../../../../../src/shared/workbench/agent-model-connection'
import { ReviewDiffDialog, type Preview } from './ReviewDiffDialog'
import { ReviewModelList } from './ReviewModelList'
import { useReview } from './review-context'
import {
  choiceKey,
  defaultModel,
  emptyDraft,
  names,
  nativeDefault,
  nativeFiles,
  paths,
  protocols,
  resolveMapping,
  roles,
  savedKey,
  tiers,
  type Choice,
  type Draft,
  type ReviewAgent,
  type Saved
} from './review-fixtures'

function availableChoices(provider: ProviderSummary, agent: ReviewAgent) {
  return prioritizeAutoModels(
    provider.endpoints.flatMap((endpoint) =>
      protocols[agent].includes(endpoint.protocol)
        ? endpoint.models
            .filter((model) => isProviderModelEnabled(provider, endpoint, model))
            .map((model) => ({ model, endpoint, key: choiceKey(endpoint, model) }))
        : []
    ),
    ({ model }) => model
  )
}

function modelsForEndpoint(choices: Choice[], endpointId?: string): string[] {
  return choices.filter(({ endpoint }) => endpoint.id === endpointId).map(({ model }) => model)
}

export function AgentModelConnection({ agent }: { agent: ReviewAgent }) {
  const review = useReview()
  const { data, phase, refresh } = useModelConnectionOverview()
  useEffect(() => listenForModelConnectionRefresh(() => void refresh()), [refresh])
  const key = savedKey(agent)
  const active = review.saved[key]
  const draft = review.drafts[key] ?? active?.draft ?? emptyDraft
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [working, setWorking] = useState(false)
  const switchRef = useRef<HTMLButtonElement>(null)
  const originals = nativeFiles(agent, undefined, review.openCodeFormat)
  const compatible = (data?.providers ?? []).flatMap((provider) => {
    const choices = availableChoices(provider, agent)
    return choices.length ? [{ provider, choices }] : []
  })
  const provider = compatible.find((item) => item.provider.id === draft.providerId)
  const previousEndpoint = provider?.provider.endpoints.find(({ id }) =>
    draft.modelKey.startsWith(`${id}:`)
  )?.id
  const fields =
    agent === 'claude'
      ? roles
      : agent === 'opencode' || agent === 'opencode2'
        ? [{ id: 'small', label: '小模型' }]
        : []
  const openCode = agent === 'opencode' || agent === 'opencode2'
  const hasList = openCode || agent === 'claude' || agent === 'copilot' || agent === 'grok'

  function resolve(next: Draft) {
    const target = compatible.find(({ provider }) => provider.id === next.providerId)
    const choice = target?.choices.find(({ key }) => key === next.modelKey)
    if (!target || !choice) {
      return null
    }
    const sameEndpoint = modelsForEndpoint(target.choices, choice.endpoint.id)
    const required = new Map([[choice.model, '默认模型']])
    if (agent === 'claude') {
      for (const { id, tierName } of tiers) {
        const mapped = resolveMapping(next.mappings[id], choice.model)
        if (mapped && sameEndpoint.includes(mapped)) {
          required.set(
            mapped,
            [...(required.has(mapped) ? [required.get(mapped)] : []), tierName].join(' · ')
          )
        }
      }
    }
    if (openCode) {
      const small = resolveMapping(next.mappings.small, choice.model)
      if (small) {
        required.set(small, small === choice.model ? '默认模型 · 小模型' : '小模型')
      }
    }
    const invalid =
      fields.some(({ id }) => {
        const value = next.mappings[id]
        return (
          value &&
          value !== defaultModel &&
          value !== nativeDefault &&
          !sameEndpoint.includes(value)
        )
      }) || next.models.some((model) => !sameEndpoint.includes(model))
    const missingKey = agent === 'grok' && !target.provider.keyConfigured
    const normalized = {
      ...next,
      models: hasList
        ? [
            ...new Set([
              ...(openCode && !next.models.length ? sameEndpoint : next.models),
              ...required.keys()
            ])
          ]
        : []
    }
    const plan: Saved | null =
      invalid || missingKey
        ? null
        : {
            draft: normalized,
            managesKey: target.provider.keyConfigured === true,
            files: nativeFiles(
              agent,
              {
                provider: target.provider,
                choice,
                draft: normalized
              },
              review.openCodeFormat
            )
          }
    return { sameEndpoint, required, invalid, missingKey, plan }
  }

  const current = resolve(draft)
  const loading = phase === 'loading' && !data
  const unavailable = phase !== 'ready' || working

  async function commit(next: Saved | null) {
    if (working) {
      return
    }
    setWorking(true)
    await Promise.resolve()
    if (review.failWrites) {
      toast.error('未能写入原生配置。上次保存的接入未更改。')
      setWorking(false)
      return
    }
    review.setSaved((saved) => {
      const values = { ...saved }
      if (next) {
        values[key] = next
      } else {
        delete values[key]
      }
      return values
    })
    review.setDrafts((drafts) => {
      const values = { ...drafts }
      if (next) {
        values[key] = next.draft
      } else {
        delete values[key]
      }
      return values
    })
    setWorking(false)
    setPreview(null)
    toast.success(next ? '已接入' : '已解除接入')
  }

  function update(next: Draft) {
    const result = resolve(next)
    review.setDrafts((drafts) => ({ ...drafts, [key]: result?.plan?.draft ?? next }))
    if (!active || !result?.plan || unavailable) {
      return
    }
    if (active.managesKey !== result.plan.managesKey && switchRef.current) {
      setPreview({
        mode: 'connect',
        opener: switchRef.current,
        before: active.files,
        after: result.plan.files,
        plan: result.plan
      })
    } else {
      void commit(result.plan)
    }
  }

  function renderField(field: (typeof fields)[number], grouped = false) {
    const automatic = 'defaultLabel' in field
    const value = draft.mappings[field.id] ?? (automatic ? nativeDefault : defaultModel)
    const command = 'command' in field ? field.command : undefined
    const choices = [
      {
        value: automatic ? nativeDefault : defaultModel,
        label: automatic ? field.defaultLabel : '跟随默认模型'
      },
      ...(current?.sameEndpoint ?? []).map((model) => ({ value: model, label: model }))
    ]
    if (!choices.some((option) => option.value === value)) {
      choices.push({ value, label: `${value}（当前协议不可用）` })
    }
    const control = (
      <AgentChoiceMenu
        label={command ? `${field.label} ${command}` : field.label}
        row
        value={value}
        choices={choices}
        disabled={unavailable || !current}
        onChange={(model) => {
          if (value !== model) {
            update({ ...draft, mappings: { ...draft.mappings, [field.id]: model } })
          }
        }}
      />
    )
    return grouped ? (
      <div key={field.id} className="flex min-h-7 min-w-0 items-center justify-between gap-3">
        <span
          className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground"
          aria-hidden="true"
        >
          <span>{field.label}</span>
          {command && <code className="font-mono text-xs">{command}</code>}
        </span>
        <div className="min-w-0 max-w-[55%] shrink-0 [&>div]:justify-end [&>div>span]:sr-only">
          {control}
        </div>
      </div>
    ) : (
      <div key={field.id}>{control}</div>
    )
  }

  return (
    <section lang="zh" className="amc-stack amc-panel" aria-label="模型接入">
      <div className="min-w-0">
        <div className="amc-panel-heading">
          <p role="heading" aria-level={4} className="text-xs font-medium leading-none">
            模型接入
          </p>
          <div className="amc-actions ml-auto flex-nowrap">
            {loading ? (
              <span aria-hidden="true" className="amc-skeleton h-4 w-7" />
            ) : (
              <>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-xs"
                      aria-label={`预览 ${names[agent]} 配置差异`}
                      disabled={!active && (unavailable || !current?.plan)}
                      onClick={(event) => {
                        const after = active?.files ?? current?.plan?.files
                        if (after) {
                          setPreview({
                            mode: 'inspect',
                            opener: event.currentTarget,
                            before: originals,
                            after
                          })
                        }
                      }}
                    >
                      <FileDiff />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">预览配置差异</TooltipContent>
                </Tooltip>
                <Switch
                  ref={switchRef}
                  aria-label="模型接入"
                  checked={!!active}
                  disabled={unavailable || (!active && !current?.plan)}
                  onCheckedChange={(checked) => {
                    if (!switchRef.current) {
                      return
                    }
                    if (checked && current?.plan) {
                      setPreview({
                        mode: 'connect',
                        opener: switchRef.current,
                        before: originals,
                        after: current.plan.files,
                        plan: current.plan
                      })
                    } else if (!checked && active) {
                      setPreview({
                        mode: 'disconnect',
                        opener: switchRef.current,
                        before: active.files,
                        after: originals
                      })
                    }
                  }}
                />
              </>
            )}
          </div>
        </div>
        {!loading && <AgentRowMeta>{paths[agent]}</AgentRowMeta>}
      </div>
      {loading ? (
        <ModelConnectionSkeleton />
      ) : (
        <div className="amc-fields">
          <SettingField label="提供商" labelVariant="agent">
            {(id) => (
              <ModelSettingSelect
                id={id}
                options={compatible.map(({ provider }) => ({
                  value: provider.id,
                  label: provider.name,
                  icon: <ProviderIcon builtIn={!!provider.builtIn} />
                }))}
                value={draft.providerId}
                placeholder="选择提供商"
                disabled={unavailable}
                onChange={(providerId) => {
                  const choices =
                    compatible.find(({ provider }) => provider.id === providerId)?.choices ?? []
                  const choice = choices[0]
                  update({
                    ...draft,
                    providerId,
                    modelKey: choice?.key ?? '',
                    models: hasList ? modelsForEndpoint(choices, choice?.endpoint.id) : []
                  })
                }}
              />
            )}
          </SettingField>
          <SettingField label="默认模型" labelVariant="agent">
            {(id) => (
              <ModelSettingSelect
                id={id}
                options={(provider?.choices ?? []).map(({ key, model, endpoint }) => ({
                  value: key,
                  label: model,
                  protocol: endpoint.protocol
                }))}
                value={draft.modelKey}
                placeholder="选择默认模型"
                disabled={unavailable || !provider}
                onChange={(modelKey) => {
                  const choices = provider?.choices ?? []
                  const choice = choices.find(({ key }) => key === modelKey)
                  update({
                    ...draft,
                    modelKey,
                    models:
                      hasList && choice?.endpoint.id !== previousEndpoint
                        ? modelsForEndpoint(choices, choice?.endpoint.id)
                        : draft.models
                  })
                }}
              />
            )}
          </SettingField>
        </div>
      )}
      {current?.missingKey && (
        <p className="text-xs text-muted-foreground" role="status">
          Grok Build 需要提供商专用 API 密钥。选择有密钥的提供商。
        </p>
      )}
      {!loading && (fields.length > 0 || hasList) && (
        <Collapsible
          open={detailsOpen || current?.invalid}
          onOpenChange={setDetailsOpen}
          className="amc-details"
        >
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-ml-2 h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              详情设置{' '}
              <ChevronDown
                className={`size-3.5 transition-transform ${detailsOpen || current?.invalid ? 'rotate-180' : ''}`}
              />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-1 pt-1">
            {agent === 'claude' ? (
              <div
                role="group"
                aria-label="档位"
                className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3"
              >
                <span
                  className="flex h-7 items-center text-xs text-muted-foreground"
                  aria-hidden="true"
                >
                  档位
                </span>
                <div className="min-w-0 space-y-1">
                  {fields.map((field) => renderField(field, true))}
                </div>
              </div>
            ) : (
              fields.map((field) => renderField(field))
            )}
            {hasList && (
              <ReviewModelList
                available={
                  current?.sameEndpoint ??
                  modelsForEndpoint(provider?.choices ?? [], previousEndpoint)
                }
                required={current?.required ?? new Map()}
                selection={
                  openCode && !draft.models.length ? (current?.sameEndpoint ?? []) : draft.models
                }
                disabled={unavailable || !current}
                onChange={(models) => update({ ...draft, models })}
              />
            )}
          </CollapsibleContent>
        </Collapsible>
      )}
      {preview && (
        <ReviewDiffDialog
          agent={agent}
          preview={preview}
          saving={working}
          onClose={() => setPreview(null)}
          onCommit={() => void commit(preview.plan ?? null)}
        />
      )}
    </section>
  )
}

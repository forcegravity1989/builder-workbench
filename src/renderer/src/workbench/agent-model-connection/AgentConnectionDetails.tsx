import { ChevronDown } from 'lucide-react'
import { AgentChoiceMenu } from '@/components/agent/launch-settings/AgentChoiceMenu'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  CLAUDE_MODEL_TIERS,
  claudeModelMappingKeys,
  connectionModelListRoles,
  isOpenCodeModelConnectionAgent,
  resolveConnectionModel,
  type ModelConnectionAgent,
  type ModelConnectionMappings
} from '../../../../shared/workbench/agent-model-connection'
import { ConnectionModelList } from './ConnectionModelList'
import type { ModelSettingOption } from './model-connection-ui'

type Field = {
  id: keyof ModelConnectionMappings
  label: string
  command?: string
  nativeDefault?: string
}
const optionalFields: Field[] = [
  { id: 'subagent', label: '子代理', nativeDefault: '由 Claude 自己挑选' },
  { id: 'classifier', label: '自动模式分类器', nativeDefault: '由 Claude 自己挑选' },
  { id: 'advisor', label: '顾问', command: '/advisor', nativeDefault: '关闭顾问' }
]
const claudeFields: Field[] = [
  ...CLAUDE_MODEL_TIERS.map((id) => ({
    id,
    label: `${id[0].toUpperCase()}${id.slice(1)}`,
    command: `/model ${id}`
  })),
  ...optionalFields
]

export function connectionDetailFields(agent: ModelConnectionAgent, version: string): Field[] {
  if (agent === 'claude') {
    const supported = new Set(claudeModelMappingKeys(version))
    return claudeFields.filter(({ id }) => supported.has(id))
  }
  return isOpenCodeModelConnectionAgent(agent) ? [{ id: 'small', label: '小模型' }] : []
}

export function connectionDetailMappings(
  fields: Field[],
  mappings: ModelConnectionMappings = {}
): ModelConnectionMappings {
  return Object.fromEntries(
    fields.map(({ id, nativeDefault }) => [
      id,
      mappings[id] ?? (nativeDefault ? '$auto' : '$default')
    ])
  )
}

export function requiredConnectionModels(
  agent: ModelConnectionAgent,
  model: string,
  mappings: ModelConnectionMappings
): Map<string, string> {
  const required = new Map([[model, '默认模型']])
  for (const role of connectionModelListRoles(agent)) {
    const selected = resolveConnectionModel(mappings[role], model)
    if (selected) {
      const label = role === 'small' ? '小模型' : claudeFields.find(({ id }) => id === role)?.label
      required.set(selected, [required.get(selected), label].filter(Boolean).join(' · '))
    }
  }
  return required
}

export function AgentConnectionDetails({
  agent,
  fields,
  mappings,
  models,
  defaultModel,
  modelList,
  open,
  disabled,
  onOpenChange,
  onChange,
  onModelListChange
}: {
  agent: ModelConnectionAgent
  fields: Field[]
  mappings: ModelConnectionMappings
  models: ModelSettingOption[]
  defaultModel?: string
  modelList?: string[]
  open: boolean
  disabled: boolean
  onOpenChange(open: boolean): void
  onChange(mappings: ModelConnectionMappings): void
  onModelListChange(models: string[]): void
}): React.JSX.Element | null {
  if (!fields.length && !modelList) {
    return null
  }
  const available = models.map(({ value }) => value)
  const invalid =
    fields.some(({ id }) => {
      const value = mappings[id]
      return value && !['$auto', '$default'].includes(value) && !available.includes(value)
    }) || modelList?.some((id) => !available.includes(id))
  const rows = fields.map(({ id, label, command, nativeDefault }) => {
    const fallback = nativeDefault ? '$auto' : '$default'
    const value = mappings[id] ?? fallback
    const missing = value !== fallback && !available.includes(value)
    return (
      <AgentChoiceMenu
        key={id}
        row
        label={command ? `${label} ${command}` : label}
        labelContent={
          command ? (
            <span className="flex flex-wrap items-baseline gap-x-1.5">
              <span>{label}</span>
              <code className="font-mono text-xs">{command}</code>
            </span>
          ) : undefined
        }
        disabled={disabled || !defaultModel}
        value={value}
        choices={[
          { value: fallback, label: nativeDefault ?? '跟随默认模型' },
          ...models,
          ...(missing ? [{ value, label: `${value}（当前协议不可用）` }] : [])
        ]}
        onChange={(next) => {
          if (next !== value) {
            onChange({ ...mappings, [id]: next })
          }
        }}
      />
    )
  })
  return (
    <Collapsible open={open || Boolean(invalid)} onOpenChange={onOpenChange} asChild>
      <div className="amc-details">
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-2 h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            详情设置
            <ChevronDown
              className={cn('size-3.5 transition-transform', (open || invalid) && 'rotate-180')}
            />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent asChild>
          <div className="space-y-1 pt-1">
            {agent === 'claude' ? (
              <div
                role="group"
                aria-label="档位"
                className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3"
              >
                <span
                  aria-hidden="true"
                  className="flex h-7 items-center text-xs text-muted-foreground"
                >
                  档位
                </span>
                <div className="min-w-0 space-y-1">{rows}</div>
              </div>
            ) : (
              rows
            )}
            {modelList && (
              <ConnectionModelList
                available={available}
                required={
                  defaultModel ? requiredConnectionModels(agent, defaultModel, mappings) : new Map()
                }
                selection={modelList}
                disabled={disabled || !defaultModel}
                onChange={onModelListChange}
              />
            )}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  )
}

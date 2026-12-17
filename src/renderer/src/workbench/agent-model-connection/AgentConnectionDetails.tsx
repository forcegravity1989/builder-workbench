import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type {
  ModelConnectionAgent,
  ModelConnectionMappings
} from '../../../../shared/workbench/agent-model-connection'
import { isOpenCodeModelConnectionAgent } from '../../../../shared/workbench/agent-model-connection'
import { ModelSettingSelect, SettingField, type ModelSettingOption } from './model-connection-ui'

export function connectionDetailFields(
  agent: ModelConnectionAgent
): { id: keyof ModelConnectionMappings; label: string }[] {
  return agent === 'claude'
    ? (['haiku', 'sonnet', 'opus', 'fable'] as const).map((id) => ({
        id,
        label: `${id.toUpperCase()} 模型映射`
      }))
    : isOpenCodeModelConnectionAgent(agent)
      ? [{ id: 'small', label: '小模型' }]
      : []
}

export function connectionDetailMappings(
  agent: ModelConnectionAgent,
  mappings: ModelConnectionMappings = {}
): ModelConnectionMappings {
  const next = { ...mappings }
  for (const { id } of connectionDetailFields(agent)) {
    next[id] ??= '$default'
  }
  return next
}

export function AgentConnectionDetails({
  agent,
  mappings,
  models,
  open,
  disabled,
  onOpenChange,
  onChange
}: {
  agent: ModelConnectionAgent
  mappings: ModelConnectionMappings
  models: ModelSettingOption[]
  open: boolean
  disabled: boolean
  onOpenChange(open: boolean): void
  onChange(mappings: ModelConnectionMappings): void
}): React.JSX.Element | null {
  const fields = connectionDetailFields(agent)
  if (!fields.length) {
    return null
  }
  const model = (value: string) => models.some((option) => option.value === value)
  const invalid = fields.some(
    ({ id }) => mappings[id] && mappings[id] !== '$default' && !model(mappings[id]!)
  )
  return (
    <Collapsible open={open || invalid} onOpenChange={onOpenChange} className="amc-details">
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
      <CollapsibleContent forceMount className="data-[state=closed]:hidden">
        <div className="mt-2 space-y-4 rounded-md border border-border/60 bg-muted/20 px-3 py-3">
          {fields.map(({ id, label }) => {
            const value = mappings[id]
            const missing = value && value !== '$default' && !model(value)
            return (
              <SettingField key={id} label={label} labelVariant="agent">
                {(controlId) => (
                  <ModelSettingSelect
                    id={controlId}
                    disabled={disabled}
                    value={value ?? '$default'}
                    options={[
                      { value: '$default', label: '跟随默认模型' },
                      ...models,
                      ...(missing ? [{ value, label: `${value}（当前协议不可用）` }] : [])
                    ]}
                    onChange={(value) => onChange({ ...mappings, [id]: value })}
                  />
                )}
              </SettingField>
            )
          })}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

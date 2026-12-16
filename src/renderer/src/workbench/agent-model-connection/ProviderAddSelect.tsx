import { Plus } from 'lucide-react'
import { useRef, type Ref } from 'react'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger
} from '@/components/ui/select'
import type { BuiltInProviderOption } from '../../../../shared/workbench/agent-model-connection'
import { ProviderIcon } from './model-connection-ui'

export function ProviderAddSelect({
  triggerRef,
  missing,
  disabled,
  onCustom,
  onBuiltIn
}: {
  triggerRef: Ref<HTMLButtonElement>
  missing: BuiltInProviderOption[]
  disabled: boolean
  onCustom(): void
  onBuiltIn(id: string): void
}): React.JSX.Element {
  const openMenu = useRef(false)
  const openingEditor = useRef(false)
  return (
    <Select
      value=""
      disabled={disabled}
      onOpenChange={(open) => {
        openMenu.current = open
        if (open) {
          openingEditor.current = false
        }
      }}
      onValueChange={(value) => {
        if (value === 'custom') {
          if (openMenu.current) {
            openingEditor.current = true
          } else {
            onCustom()
          }
        } else if (value) {
          onBuiltIn(value)
        }
      }}
    >
      <SelectTrigger
        ref={triggerRef}
        size="xs"
        className="amc-add-provider"
        aria-label="添加模型供应商"
      >
        <Plus aria-hidden="true" />
      </SelectTrigger>
      <SelectContent
        position="popper"
        align="end"
        lang="zh"
        onCloseAutoFocus={(event) => {
          if (openingEditor.current) {
            event.preventDefault()
            onCustom()
          }
        }}
      >
        {!!missing.length && (
          <>
            <SelectGroup>
              <SelectLabel>内置</SelectLabel>
              {missing.map(({ id, name }) => (
                <SelectItem key={id} value={id} textValue={name}>
                  <ProviderIcon builtIn />
                  {name}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectSeparator />
          </>
        )}
        <SelectItem value="custom" textValue="添加自定义供应商">
          <ProviderIcon builtIn={false} />
          添加自定义供应商
        </SelectItem>
      </SelectContent>
    </Select>
  )
}

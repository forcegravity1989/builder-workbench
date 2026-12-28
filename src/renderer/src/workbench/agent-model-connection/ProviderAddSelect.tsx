import { Plus } from 'lucide-react'
import { useRef, useState, type Ref } from 'react'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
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
  const [menuOpen, setMenuOpen] = useState(false)
  const openingEditor = useRef(false)
  return (
    <Select
      value=""
      open={menuOpen}
      disabled={disabled}
      onOpenChange={(open) => {
        setMenuOpen(open)
        if (open) {
          openingEditor.current = false
        }
      }}
      onValueChange={(value) => {
        if (value === 'custom') {
          if (menuOpen) {
            openingEditor.current = true
          } else {
            onCustom()
          }
        } else if (value) {
          onBuiltIn(value)
        }
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild data-slot="select-trigger">
          <SelectTrigger
            ref={triggerRef}
            size="xs"
            className="amc-add-provider"
            aria-label="添加模型提供商"
          >
            <Plus aria-hidden="true" />
          </SelectTrigger>
        </TooltipTrigger>
        {!menuOpen && <TooltipContent lang="zh">添加模型提供商</TooltipContent>}
      </Tooltip>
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
        <SelectItem value="custom" textValue="自定义提供商">
          <ProviderIcon builtIn={false} />
          自定义提供商
        </SelectItem>
      </SelectContent>
    </Select>
  )
}

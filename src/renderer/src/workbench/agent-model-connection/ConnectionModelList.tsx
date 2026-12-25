import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'

export function ConnectionModelList({
  available,
  required,
  selection,
  disabled,
  onChange
}: {
  available: string[]
  required: Map<string, string>
  selection: string[]
  disabled: boolean
  onChange(value: string[]): void
}): React.JSX.Element {
  const entries = [...new Set([...available, ...selection, ...required.keys()])]
  const selected = new Set([...selection, ...required.keys()])
  const summary = `${selected.size} / ${entries.length} 个模型`
  const unavailable = selection.filter((id) => !available.includes(id))
  return (
    <div>
      <div className="flex min-h-7 min-w-0 items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">模型列表</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild disabled={disabled}>
            <Button
              type="button"
              variant="outline"
              size="xs"
              aria-label={`模型列表: ${summary}`}
              className="min-w-0 max-w-full"
            >
              <span className="truncate text-xs">{summary}</span>
              <ChevronDown className="size-3 shrink-0" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            collisionPadding={8}
            className="w-80 max-w-(--radix-dropdown-menu-content-available-width)"
            aria-label="模型列表"
          >
            {entries.map((id) => (
              <DropdownMenuCheckboxItem
                key={id}
                checked={selected.has(id)}
                disabled={required.has(id)}
                aria-description={required.get(id)}
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={(checked) => {
                  const next = new Set(selected)
                  if (checked) {
                    next.add(id)
                  } else {
                    next.delete(id)
                  }
                  onChange(entries.filter((entry) => next.has(entry)))
                }}
              >
                <span className="min-w-0 truncate">{id}</span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {unavailable.length > 0 && (
        <p className="mt-1 text-xs break-words text-muted-foreground" role="status">
          当前协议不再支持 {unavailable.join('、')}。从模型列表取消勾选后重试。
        </p>
      )}
    </div>
  )
}

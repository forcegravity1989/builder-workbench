import { CircleAlert } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export function CodexSecurityWarning({
  label,
  children
}: {
  label: string
  children: string
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="grid size-5 shrink-0 place-items-center rounded text-yellow-600 focus-visible:ring-2 focus-visible:ring-ring dark:text-yellow-400"
        >
          <CircleAlert aria-hidden="true" className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{children}</TooltipContent>
    </Tooltip>
  )
}

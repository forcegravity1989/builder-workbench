import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'

export function WorkbenchNavigationButton({
  label,
  active,
  tooltip = label,
  tooltipSide = 'right',
  className,
  children,
  ...props
}: React.ComponentProps<'button'> & {
  label: string
  active?: boolean
  tooltip?: React.ReactNode
  tooltipSide?: 'top' | 'right'
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          {...props}
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'relative',
            active
              ? 'bg-worktree-sidebar-foreground/10 text-worktree-sidebar-foreground'
              : 'text-muted-foreground',
            className
          )}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide} sideOffset={6}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

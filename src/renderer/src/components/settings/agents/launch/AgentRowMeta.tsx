import type { ComponentProps } from 'react'
import { cn } from '@/lib/class-names'

export function AgentRowMeta({ className, ...props }: ComponentProps<'div'>): React.JSX.Element {
  return (
    <div
      {...props}
      className={cn('mt-1 truncate font-mono text-[11px] text-muted-foreground', className)}
    />
  )
}

import type { ReactNode } from 'react'
import { cn } from '@/lib/class-names'

export function AgentRowMeta({
  children,
  className
}: {
  children: ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('mt-1 truncate font-mono text-[11px] text-muted-foreground', className)}>
      {children}
    </div>
  )
}

import type { ComponentType, ReactNode } from 'react'
import { cn } from '@/lib/class-names'
import { SidebarSectionFoldChevron } from '@/components/sidebar/sidebar-section-fold'

/**
 * Workbench section header matching the native worktree section chrome.
 *
 * Why: 已固定/版本/工作区 must read as one consistent accordion. The guide
 * chevron ( › / ▾ ) sits right after the title — it only cues "this expands",
 * clicking the whole row toggles, and section actions stay pinned to the right.
 */
export function WorkbenchSidebarSectionHeader({
  icon: Icon,
  children,
  action,
  collapsed = false,
  onToggle,
  revealControlsOnWorkspaceHover = false,
  keepControlsVisible = false
}: {
  icon: ComponentType<{ className?: string }>
  children: ReactNode
  action?: ReactNode
  collapsed?: boolean
  onToggle?: () => void
  revealControlsOnWorkspaceHover?: boolean
  keepControlsVisible?: boolean
}) {
  const interactive = typeof onToggle === 'function'
  const controlsHiddenUntilReveal = revealControlsOnWorkspaceHover && !keepControlsVisible
  const chevronRevealClass = controlsHiddenUntilReveal
    ? cn(
        'can-hover:opacity-0 can-hover:transition-opacity can-hover:duration-150 motion-reduce:transition-none',
        'can-hover:group-hover/version-section:opacity-100',
        'can-hover:[[data-sidebar-content-shell]:hover_&]:opacity-100',
        'can-hover:group-focus-within/section-header:opacity-100'
      )
    : undefined
  const actionsRevealClass = controlsHiddenUntilReveal
    ? cn(
        chevronRevealClass,
        'can-hover:pointer-events-none',
        'can-hover:group-hover/version-section:pointer-events-auto',
        'can-hover:[[data-sidebar-content-shell]:hover_&]:pointer-events-auto',
        'can-hover:group-focus-within/section-header:pointer-events-auto'
      )
    : undefined
  return (
    <div
      className={cn(
        // Inside worktree-sidebar-scrollbar (8px stable gutter), pr-0 aligns right-edge actions with the Projects header's px-2.
        'group/section-header flex h-7 items-center gap-1.5 pl-[10px] pr-0 text-[13px] font-semibold leading-none text-foreground',
        interactive && 'cursor-pointer select-none'
      )}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-expanded={interactive ? !collapsed : undefined}
      onClick={
        interactive
          ? (event) => {
              onToggle()
              // A clicked header must not keep focus once the pointer leaves.
              if (event.detail > 0) {
                event.currentTarget.blur()
              }
            }
          : undefined
      }
      onKeyDown={
        interactive
          ? (event) => {
              // Why target check: action buttons (帮助/新建) live inside this row;
              // their Enter/Space must activate the button, not bubble up and
              // collapse the section. Only the header surface itself toggles.
              if (event.target !== event.currentTarget) {
                return
              }
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onToggle?.()
              }
            }
          : undefined
      }
    >
      <span className="flex size-4 shrink-0 items-center justify-center">
        <Icon className="size-3" />
      </span>
      <span className="min-w-0 truncate">{children}</span>
      <span
        className={cn('flex shrink-0 items-center text-muted-foreground/60', chevronRevealClass)}
        aria-hidden
      >
        <SidebarSectionFoldChevron collapsed={collapsed} />
      </span>
      <span className="min-w-0 flex-1" />
      {action ? (
        <span
          className={cn('flex shrink-0 items-center gap-1', actionsRevealClass)}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {action}
        </span>
      ) : null}
    </div>
  )
}

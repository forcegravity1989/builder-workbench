import React from 'react'
import { ChevronRight } from 'lucide-react'
import { DropdownMenuCheckboxItem, DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { HostListSearchField } from '@/components/host-picker/HostListSearchField'
import { HostListOverflowNote } from '@/components/host-picker/HostListOverflowNote'
import { noHostsMatchLabel } from '@/components/host-picker/host-picker-copy'
import { useTranslate } from '@/i18n/use-translate'
import type { AutomationHostCatalogEntry } from '../hosts/automation-host-catalog-types'
import { buildAutomationHostFilterGroups } from './automation-host-filter-groups'

/**
 * Multi-select Host checklist for the list filter, grouped by builder. One row per
 * builder by default (collapsed), each expandable to its hosts; a search narrows
 * across builders and opens the matches. Each open builder stays bounded, so a
 * builder that imported thousands of SSH hosts cannot blow up the menu.
 */
export function AutomationHostFilterGroups({
  entries,
  selectedHostKeys,
  onToggle
}: {
  entries: readonly AutomationHostCatalogEntry[]
  selectedHostKeys: readonly string[]
  onToggle: (stableKey: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = React.useState('')
  const [expandedKeys, setExpandedKeys] = React.useState<readonly string[]>([])
  const model = React.useMemo(
    () => buildAutomationHostFilterGroups(entries, { selectedKeys: selectedHostKeys, query }),
    [entries, selectedHostKeys, query]
  )
  const queryActive = query.trim() !== ''
  const toggleGroup = (authorityKey: string): void =>
    setExpandedKeys((previous) =>
      previous.includes(authorityKey)
        ? previous.filter((key) => key !== authorityKey)
        : [...previous, authorityKey]
    )
  return (
    <>
      {model.searchable ? <HostListSearchField value={query} onChange={setQuery} inMenu /> : null}
      {model.groups.length === 0 && queryActive ? (
        <div className="px-2 py-1.5 text-xs text-muted-foreground">{noHostsMatchLabel(t)}</div>
      ) : null}
      {model.groups.map((group) => {
        // A search or a chosen host keeps the group open; its header must then not
        // advertise a toggle that cannot close it.
        const forced = queryActive || group.hasSelection
        const expanded = !model.collapsible || forced || expandedKeys.includes(group.authorityKey)
        return (
          <React.Fragment key={group.authorityKey}>
            {model.collapsible ? (
              <DropdownMenuItem
                aria-expanded={expanded}
                onSelect={(event) => {
                  event.preventDefault()
                  if (!forced) {
                    toggleGroup(group.authorityKey)
                  }
                }}
                className="flex items-center justify-between gap-2"
              >
                <span className="truncate">{group.authorityLabel}</span>
                <span className="flex shrink-0 items-center gap-1 text-[10px] text-muted-foreground">
                  {group.totalCount}
                  {group.hasSelection ? (
                    <span className="size-1 rounded-full bg-foreground" />
                  ) : null}
                  {forced ? null : (
                    <ChevronRight className={expanded ? 'size-3 rotate-90' : 'size-3'} />
                  )}
                </span>
              </DropdownMenuItem>
            ) : null}
            {expanded ? (
              <div
                className={model.collapsible ? 'ml-2 border-l border-border/50 pl-1' : undefined}
              >
                {group.rows.map((row) => (
                  <DropdownMenuCheckboxItem
                    key={row.id}
                    checked={row.checked}
                    onCheckedChange={() => onToggle(row.id)}
                    onSelect={(event) => event.preventDefault()}
                  >
                    {row.label}
                  </DropdownMenuCheckboxItem>
                ))}
                <HostListOverflowNote hiddenCount={group.hiddenCount} />
              </div>
            ) : null}
          </React.Fragment>
        )
      })}
    </>
  )
}

import { boundHostList, HOST_LIST_ROW_LIMIT } from '@/components/host-picker/bounded-host-list'
import type { AutomationHostCatalogEntry } from '../hosts/automation-host-catalog-types'
import { groupAutomationHostEntriesByAuthority } from '../hosts/automation-host-picker-groups'

/**
 * One visible group in the filter's Host submenu: a builder (authority) and the
 * hosts it can reach, already narrowed by the search query and bounded to a page.
 *
 * The list used to be flat, so every builder's Self, its SSH targets and its own
 * "Unassigned legacy automations" bucket stacked into a wall of addresses with the
 * orphan bucket repeated once per builder. Grouping one line per builder and
 * collapsing by default keeps that wall to a single row until a builder is opened.
 */
export type AutomationHostFilterGroup = {
  authorityKey: string
  authorityLabel: string
  /** Total hosts on this builder, regardless of the current search. */
  totalCount: number
  /** Whether any host in this builder is currently selected (drives the header dot). */
  hasSelection: boolean
  /** Bounded, search-filtered rows to render when the group is open. */
  rows: { id: string; label: string; checked: boolean }[]
  /** Matching hosts the page limit hid; shown as an overflow note inside the group. */
  hiddenCount: number
}

export type AutomationHostFilterGroupsModel = {
  groups: AutomationHostFilterGroup[]
  /** Offer a search field once the catalog is large enough to need one. */
  searchable: boolean
  /** Collapse behind a header only when there is more than one builder to fold. */
  collapsible: boolean
}

/**
 * Pure projection shared by the Host filter submenu; no React so it can be tested
 * directly. `query` matches a host label or its builder label, so typing a builder
 * name surfaces every host on it.
 */
export function buildAutomationHostFilterGroups(
  entries: readonly AutomationHostCatalogEntry[],
  options: { selectedKeys: readonly string[]; query: string }
): AutomationHostFilterGroupsModel {
  const selected = new Set(options.selectedKeys)
  const query = options.query.trim()
  const grouped = groupAutomationHostEntriesByAuthority(entries)
  const groups: AutomationHostFilterGroup[] = []
  for (const group of grouped) {
    const selectedHere = new Set(
      group.entries.filter((entry) => selected.has(entry.stableKey)).map((entry) => entry.stableKey)
    )
    const bound = boundHostList(
      group.entries.map((entry) => ({
        id: entry.stableKey,
        label: entry.label,
        searchText: entry.authorityLabel
      })),
      { query: options.query, pinnedIds: selectedHere }
    )
    // A search that matches nothing in this builder drops the builder's header too.
    if (query !== '' && bound.shown.length === 0) {
      continue
    }
    groups.push({
      authorityKey: group.authorityKey,
      authorityLabel: group.authorityLabel,
      totalCount: group.entries.length,
      hasSelection: selectedHere.size > 0,
      rows: bound.shown.map((row) => ({ ...row, checked: selected.has(row.id) })),
      hiddenCount: bound.hiddenCount
    })
  }
  return {
    groups,
    searchable: entries.length > HOST_LIST_ROW_LIMIT || options.query !== '',
    collapsible: grouped.length > 1
  }
}

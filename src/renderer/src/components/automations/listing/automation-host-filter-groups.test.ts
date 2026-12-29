import { describe, expect, it } from 'vitest'
import {
  automationAuthorityCatalogKey,
  type AutomationHostCatalogEntry
} from '../hosts/automation-host-catalog-types'
import { makeAutomation, makeAutomationListRow } from '../automations-page-fixtures'
import { EMPTY_AUTOMATION_LIST_FILTER, filterAutomationListRows } from './automation-list-view'
import { buildAutomationHostFilterGroups } from './automation-host-filter-groups'

function entry(overrides: Partial<AutomationHostCatalogEntry>): AutomationHostCatalogEntry {
  return {
    stableRef: { authority: { kind: 'desktop' }, selector: { kind: 'self' } },
    owner: null,
    stableKey: 'host:desktop:self',
    label: 'This computer',
    authorityLabel: 'This computer',
    kind: 'self',
    catalogState: 'authoritative',
    authorityHealth: 'fresh',
    executionHealth: 'connected',
    querySupport: 'scoped',
    ...overrides
  }
}

function runtimeSelf(envId: string, label: string): AutomationHostCatalogEntry {
  return entry({
    stableRef: { authority: { kind: 'runtime', environmentId: envId }, selector: { kind: 'self' } },
    stableKey: `host:runtime:${envId}:self`,
    label,
    authorityLabel: label
  })
}

function runtimeOrphan(envId: string, authorityLabel: string): AutomationHostCatalogEntry {
  return entry({
    stableRef: {
      authority: { kind: 'runtime', environmentId: envId },
      selector: { kind: 'orphan' }
    },
    stableKey: `host:runtime:${envId}:orphan`,
    label: 'Unassigned legacy automations',
    authorityLabel,
    kind: 'orphan'
  })
}

function desktopSsh(targetId: string, label: string): AutomationHostCatalogEntry {
  return entry({
    stableRef: { authority: { kind: 'desktop' }, selector: { kind: 'ssh', targetId } },
    stableKey: `host:desktop:ssh:${targetId}`,
    label,
    kind: 'ssh'
  })
}

describe('buildAutomationHostFilterGroups', () => {
  it('folds one row per builder and exposes each builder total instead of a flat wall of orphan buckets', () => {
    const model = buildAutomationHostFilterGroups(
      [
        entry({}),
        runtimeSelf('env-a', '安迪'),
        runtimeOrphan('env-a', '安迪'),
        runtimeSelf('env-b', '浦健风'),
        runtimeOrphan('env-b', '浦健风')
      ],
      { selectedKeys: [], query: '' }
    )

    expect(model.collapsible).toBe(true)
    expect(model.groups.map((group) => group.authorityLabel)).toEqual([
      'This computer',
      '安迪',
      '浦健风'
    ])
    // Each builder still owns its own "Unassigned legacy automations" bucket — counts, not duplicates.
    expect(model.groups.map((group) => group.totalCount)).toEqual([1, 2, 2])
  })

  it('stays a flat list for a single builder', () => {
    const model = buildAutomationHostFilterGroups(
      [desktopSsh('t1', 'web-01'), desktopSsh('t2', 'web-02')],
      { selectedKeys: [], query: '' }
    )

    expect(model.collapsible).toBe(false)
    expect(model.groups).toHaveLength(1)
    expect(model.groups[0].rows.map((row) => row.label)).toEqual(['web-01', 'web-02'])
  })

  it('narrows to the builder a search names (label or host) and drops everything else on a miss', () => {
    const entries = [
      desktopSsh('t1', 'web-01'),
      runtimeSelf('env-a', '安迪'),
      runtimeOrphan('env-a', '安迪'),
      runtimeSelf('env-b', '浦健风')
    ]

    const hit = buildAutomationHostFilterGroups(entries, { selectedKeys: [], query: '安迪' })
    expect(hit.groups.map((group) => group.authorityLabel)).toEqual(['安迪'])
    expect(hit.groups[0].rows.map((row) => row.label)).toEqual([
      '安迪',
      'Unassigned legacy automations'
    ])

    const miss = buildAutomationHostFilterGroups(entries, {
      selectedKeys: [],
      query: 'no-such-host'
    })
    expect(miss.groups).toHaveLength(0)
  })

  it('搜索后清空，两个授权方的同名主机和未分配旧任务各自只筛出本方记录', () => {
    const hosts = ['env-a', 'env-b'].flatMap((env) => [
      runtimeSelf(env, 'build-server'),
      runtimeOrphan(env, 'build-server')
    ])
    const single = buildAutomationHostFilterGroups(hosts.slice(0, 2), {
      selectedKeys: ['host:runtime:env-a:orphan'],
      query: ''
    })
    expect(single.groups[0].hasSelection).toBe(true)
    expect(
      single.groups[0].rows.find((row) => row.id === 'host:runtime:env-a:orphan')?.checked
    ).toBe(true)
    const entries = [
      ...hosts,
      ...Array.from({ length: 51 }, (_, i) => desktopSsh(`t${i}`, `ssh-${i}`))
    ]
    const rows = hosts.map((host) =>
      makeAutomationListRow({
        catalogRef: host.stableRef,
        hostLabel: host.label,
        automation: makeAutomation({ id: host.kind, name: host.stableKey })
      })
    )
    const search = buildAutomationHostFilterGroups(entries, {
      selectedKeys: [],
      query: 'build-server'
    })
    expect(search.searchable).toBe(true)
    expect(search.groups).toHaveLength(2)
    for (const host of hosts) {
      const match = search.groups
        .flatMap((group) => group.rows)
        .find((row) => row.id === host.stableKey)
      expect(match?.label).toBe(host.label)
      const selectedKeys = [host.stableKey]
      const cleared = buildAutomationHostFilterGroups(entries, { selectedKeys, query: '' })
      const selected = cleared.groups.filter((group) => group.hasSelection)
      expect(selected).toHaveLength(1)
      expect(selected[0].authorityKey).toBe(automationAuthorityCatalogKey(host.stableRef.authority))
      const checked = selected[0].rows.filter((row) => row.checked).map((row) => row.id)
      expect(checked).toEqual(selectedKeys)
      const filtered = filterAutomationListRows(rows, {
        ...EMPTY_AUTOMATION_LIST_FILTER,
        hostStableKeys: checked
      })
      expect(filtered.map((row) => row.automation.name)).toEqual([host.stableKey])
    }
  })

  it('bounds a single huge builder but keeps the selected host visible', () => {
    const ssh = Array.from({ length: 60 }, (_, index) => desktopSsh(`t${index}`, `ssh-${index}`))
    const model = buildAutomationHostFilterGroups(ssh, {
      selectedKeys: ['host:desktop:ssh:t59'],
      query: ''
    })

    const group = model.groups[0]
    expect(group.rows.length).toBe(51) // the pinned selection plus one page of the rest
    expect(group.rows.some((row) => row.id === 'host:desktop:ssh:t59')).toBe(true)
    expect(group.hiddenCount).toBe(9)
  })
})

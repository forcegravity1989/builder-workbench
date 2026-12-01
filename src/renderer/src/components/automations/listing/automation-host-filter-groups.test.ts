import { describe, expect, it } from 'vitest'
import type { AutomationHostCatalogEntry } from '../hosts/automation-host-catalog-types'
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

  it('surfaces only the builder a search names, matching its label and its hosts', () => {
    const model = buildAutomationHostFilterGroups(
      [
        desktopSsh('t1', 'web-01'),
        runtimeSelf('env-a', '安迪'),
        runtimeOrphan('env-a', '安迪'),
        runtimeSelf('env-b', '浦健风')
      ],
      { selectedKeys: [], query: '安迪' }
    )

    expect(model.groups.map((group) => group.authorityLabel)).toEqual(['安迪'])
    expect(model.groups[0].rows.map((row) => row.label)).toEqual([
      '安迪',
      'Unassigned legacy automations'
    ])
  })

  it('drops every builder when the search matches nothing', () => {
    const model = buildAutomationHostFilterGroups(
      [desktopSsh('t1', 'web-01'), runtimeSelf('env-a', '安迪')],
      { selectedKeys: [], query: 'no-such-host' }
    )

    expect(model.groups).toHaveLength(0)
  })

  it('marks a builder with a selected host so the folded row still shows the choice', () => {
    const model = buildAutomationHostFilterGroups(
      [runtimeSelf('env-a', '安迪'), runtimeOrphan('env-a', '安迪')],
      { selectedKeys: ['host:runtime:env-a:orphan'], query: '' }
    )

    expect(model.groups[0].hasSelection).toBe(true)
    const orphanRow = model.groups[0].rows.find((row) => row.id === 'host:runtime:env-a:orphan')
    expect(orphanRow?.checked).toBe(true)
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

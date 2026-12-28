import { beforeEach, expect, it, vi } from 'vitest'
const call = vi.hoisted(() => vi.fn())
vi.mock('../runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: call }))
import { nativeMetricsPort } from './metrics-port'
import { nativeVersionHistoryPort } from './version-history-port'
import { submitProjectCharter } from './charter-port'
import { updateTrunkCode } from './version-cycle/trunk-update-port'
import { collectOwnerContactOptions, filterOwnerContactOptions } from './project-owner-contacts'
import { CharterSubmitRequestSchema } from '../../../shared/workbench/charter'
import { MetricScopeSchema } from '../../../shared/workbench/metrics'
import { TrunkUpdateSchema } from '../../../shared/workbench/trunk-update'
import type { VersionHistoryCatalog } from '../../../shared/workbench/version-history'

const ref = { name: 'count', definitionHash: 'definition', configurationCommit: 'a'.repeat(40) }
const scope = { repoId: 'repo', worktreeId: 'tree', hostId: 'local' }
beforeEach(() => call.mockReset())

// G2 P4 ratchet 对冲（环 4 负面清单·装配例）：owner 路由矩阵与
// version-material-port.test.ts 的 it.each 看护同一份共享实现
// （metricRuntimeRoute/routeForOwner），此处重复装配覆盖删除，
// 路由看护保留在 version-material-port 单一套件；诚实性推导例全保留。

it('preserves an unavailable source and previous evidence without turning it into zero', async () => {
  const value = {
    status: 'unknown',
    reason: { code: 'no-history', message: 'Only current values' }
  }
  call.mockResolvedValue({ ok: true, value })
  expect(
    await nativeMetricsPort().read({
      scope,
      ref,
      window: {
        kind: 'range',
        since: '2026-09-01',
        until: '2026-09-02',
        granularity: 'day',
        timezone: 'UTC'
      }
    })
  ).toEqual(value)
  call.mockResolvedValue({
    ok: false,
    error: { code: 'host-unavailable', message: 'Disconnected' }
  })
  await expect(
    nativeMetricsPort().refresh({
      scope,
      ref,
      window: {
        kind: 'range',
        since: '2026-09-01',
        until: '2026-09-02',
        granularity: 'day',
        timezone: 'UTC'
      }
    })
  ).rejects.toMatchObject({ code: 'host-unavailable', message: 'Disconnected' })
})

it('routes paired draft and catalog reads through the environment owner, preserving identities', async () => {
  const planRef = {
    kind: 'draft' as const,
    version: 'v0.5',
    cycleId: 'cycle',
    revision: `sha256:${'a'.repeat(64)}`,
    sourceWorktreeId: 'plan-tree',
    sourceHostId: 'runtime:paired'
  }
  call.mockResolvedValue({
    ok: true,
    value: {
      planRef: { ...planRef, sourceHostId: 'local' },
      revision: planRef.revision,
      source: { kind: 'draft', sourceHostId: 'local', sourceWorktreeId: 'plan-tree' }
    }
  })
  const result = await nativeVersionHistoryPort().readPlan({
    scope: { ...scope, hostId: 'runtime:paired' },
    planRef
  })
  expect(call).toHaveBeenCalledWith(
    { kind: 'environment', environmentId: 'paired' },
    'workbench.history.readPlan',
    {
      scope,
      planRef: { ...planRef, sourceHostId: 'local' }
    },
    undefined
  )
  expect(result.planRef).toEqual(planRef)
  expect(result.source).toMatchObject({ sourceHostId: 'runtime:paired' })

  call.mockReset()
  const value: VersionHistoryCatalog = {
    records: [
      {
        version: 'v1',
        cycleId: 'cycle',
        sourceCommit: 'a'.repeat(40),
        revision: `sha256:${'b'.repeat(64)}`,
        workflow: 'plan',
        committedAt: '2026-09-24T10:00:00Z'
      }
    ],
    problems: [
      {
        version: 'v0',
        sourceCommit: 'c'.repeat(40),
        workflow: 'acceptance',
        committedAt: '2026-09-17T10:00:00Z',
        code: 'migration-required',
        message: '此记录使用旧版材料格式'
      }
    ]
  }
  call.mockResolvedValue({ ok: true, value })
  const catalog = await nativeVersionHistoryPort().list({
    scope: { ...scope, hostId: 'runtime:paired' }
  })
  expect(call).toHaveBeenCalledWith(
    { kind: 'environment', environmentId: 'paired' },
    'workbench.history.list',
    { scope },
    undefined
  )
  expect(catalog).toEqual(value)

  // Wire scope projection: NativeWorkspaceScope extras (projectId, runtimeOwnerEnvironmentId)
  // must never leak onto strictObject RPC payloads, while schemas still reject unknown keys.
  const intent = {
    name: 'shunfenger',
    owner: '示例负责人',
    kind: '',
    brief: '',
    benchmark: '',
    opportunity: ''
  }
  for (const [hostId, owner, target, ownerHost] of [
    ['local', undefined, { kind: 'local' }, 'local'],
    ['runtime:paired', 'paired', { kind: 'environment', environmentId: 'paired' }, 'local']
  ] as const) {
    const scopeWithWorkspaceKeys = {
      projectId: 'proj-1',
      repoId: 'repo',
      worktreeId: 'tree',
      hostId,
      runtimeOwnerEnvironmentId: owner
    }

    call.mockReset()
    call.mockResolvedValue({ ok: true, value: { updated: true, pulled: 0 } })
    await updateTrunkCode(scopeWithWorkspaceKeys, owner)
    expect(call).toHaveBeenCalledWith(
      target,
      'workbench.trunk.update',
      { scope: { repoId: 'repo', worktreeId: 'tree', hostId: ownerHost } },
      { timeoutMs: 300_000 }
    )
    expect(() => TrunkUpdateSchema.parse(call.mock.calls[0][2])).not.toThrow()

    call.mockReset()
    call.mockResolvedValue({ ok: true, value: { mode: 'noop', filled: [] } })
    await submitProjectCharter(scopeWithWorkspaceKeys, owner, intent, false, { expectedRaw: null })
    expect(call).toHaveBeenCalledWith(
      target,
      'workbench.charter.submit',
      {
        scope: { repoId: 'repo', worktreeId: 'tree', hostId: ownerHost },
        intent,
        firstTime: false,
        edit: { expectedRaw: null }
      },
      { timeoutMs: 300_000 }
    )
    expect(() => CharterSubmitRequestSchema.parse(call.mock.calls[0][2])).not.toThrow()
  }

  expect(
    MetricScopeSchema.safeParse({ ...scope, projectId: 'proj-1', runtimeOwnerEnvironmentId: 'p' })
      .success
  ).toBe(false)
  expect(MetricScopeSchema.safeParse({ ...scope, unexpected: 'bad' }).success).toBe(false)
  expect(
    CharterSubmitRequestSchema.safeParse({
      scope: { ...scope, unexpected: 'bad' },
      intent,
      firstTime: false
    }).success
  ).toBe(false)
  expect(
    TrunkUpdateSchema.safeParse({
      scope: { ...scope, unexpected: 'bad' }
    }).success
  ).toBe(false)

  // Cached team directory contacts deduplication & search (sanitized placeholders, zero CLI calls).
  const contacts = collectOwnerContactOptions([
    {
      hosts: [
        { member_id: 'm001', name: '示例负责人 B', identity_source: 'welink-cli' },
        { member_id: 'm002', name: '  示例负责人 A  ', identity_source: 'welink-cli' },
        { member_id: 'm003', name: '', identity_source: 'welink-cli' }
      ]
    },
    {
      hosts: [
        {
          member_id: 'm002',
          name: '示例负责人 A',
          avatar: 'https://example.invalid/a.png',
          identity_source: 'welink-cli'
        }
      ]
    }
  ])
  expect(contacts).toEqual([
    { name: '示例负责人 A', memberId: 'm002', avatar: 'https://example.invalid/a.png' },
    { name: '示例负责人 B', memberId: 'm001' }
  ])
  expect(filterOwnerContactOptions(contacts, '负责人 B').map((item) => item.name)).toEqual([
    '示例负责人 B'
  ])
  expect(filterOwnerContactOptions(contacts, 'M002').map((item) => item.name)).toEqual([
    '示例负责人 A'
  ])
  expect(filterOwnerContactOptions(contacts, '自定义手动输入')).toEqual([])
})

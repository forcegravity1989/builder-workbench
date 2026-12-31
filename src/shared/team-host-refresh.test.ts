import { describe, expect, it } from 'vitest'
import type { TeamDirectoryMember } from './team-directory'
import {
  formatTeamHostDirectoryFailure,
  teamHostLabels,
  teamHostLabelTarget,
  planTeamHostRefresh,
  groupTeamHostOffers,
  selectTeamHostOffer,
  type TeamSavedHost
} from './team-host-refresh'

const member: TeamDirectoryMember = {
  member_id: 'A001',
  name: '安迪',
  identity_source: 'welink-cli'
}

const published = {
  endpoint: 'ws://10.138.18.233:6768',
  deviceToken: 'token-b',
  publicKeyB64: 'key-b',
  accessMode: 'team-read' as const
}

function saved(overrides: Partial<TeamSavedHost> & Pick<TeamSavedHost, 'id'>): TeamSavedHost {
  return {
    name: '安迪',
    managed: true,
    memberId: null,
    endpoint: 'ws://10.138.209.38:6768',
    deviceToken: 'token-a',
    publicKeys: ['key-a'],
    accessMode: 'team-read',
    ...overrides
  }
}

describe('team host refresh', () => {
  it('keeps the real directory failure reason without exposing gateway diagnostics', () => {
    expect(formatTeamHostDirectoryFailure(new Error('HTTP 429 https://private.invalid/path'))).toBe(
      'WeLink 接口触发限流（HTTP 429），请稍等几秒后重试。'
    )
    expect(formatTeamHostDirectoryFailure(new Error('ECONNRESET private.invalid'))).toBe(
      '无法连接 WeLink 内网接口，请确认已接入内网/VPN 且网络代理正常后重试。'
    )
    expect(formatTeamHostDirectoryFailure(new Error('HTTP 403 private.invalid'))).toContain(
      '访问权限'
    )
    expect(formatTeamHostDirectoryFailure(new Error('unexpected response private.invalid'))).toBe(
      '无法读取团队目录，请稍后重试。'
    )
  })
  it('identifies an old team host by member ID or by its name and unambiguous host key', () => {
    const plan = planTeamHostRefresh(member, published, [
      saved({ id: 'named', name: '安迪（A001）' })
    ])
    expect(plan).toMatchObject({
      action: 'update',
      environmentId: 'named',
      removeEnvironmentIds: []
    })
    const existing = saved({
      id: 'unchanged',
      memberId: 'a001',
      name: 'A001',
      publicKeys: [published.publicKeyB64],
      endpoint: published.endpoint,
      deviceToken: published.deviceToken
    })
    const labelTarget = (entry: TeamSavedHost, unique = true) => {
      const refresh = planTeamHostRefresh(member, published, [entry], unique, true)
      expect(refresh.action).toBe('skip')
      return teamHostLabelTarget(
        member,
        published,
        [entry],
        unique,
        refresh.environmentId,
        refresh.action
      )
    }
    expect(labelTarget(existing)).toBe(existing.id)
    expect(labelTarget({ ...existing, accessMode: 'full' })).toBe(existing.id)
    expect(labelTarget({ ...existing, name: '自定义' })).toBeNull()
    expect(labelTarget({ ...existing, managed: false })).toBeNull()
    expect(labelTarget({ ...existing, accessMode: 'full', memberId: 'B002' })).toBeNull()
    expect(labelTarget(existing, false)).toBeNull()
    const second = { ...existing, id: 'second', name: 'A001 (A001, 2)' }
    expect(labelTarget(second)).toBe(second.id)
    const labels = teamHostLabels(
      [existing, second, { id: 'manual', name: '安迪' }],
      [existing, second].map(({ id }) => ({ environmentId: id, memberId: 'A001' })),
      new Map([['a001', '安迪']])
    )
    expect([...labels.values()]).toEqual(['安迪 (A001)', '安迪 (A001, 2)'])
    const old = saved({ id: 'legacy-key', publicKeys: [published.publicKeyB64] })
    expect(planTeamHostRefresh(member, published, [old], true)).toMatchObject({
      action: 'update',
      environmentId: 'legacy-key'
    })
    expect(planTeamHostRefresh(member, published, [old], false)).toMatchObject({
      action: 'conflict',
      environmentId: null
    })
  })

  it('updates a member with a free key and preserves a key owned by a manual host', () => {
    const plan = planTeamHostRefresh(member, published, [
      saved({ id: 'old', memberId: 'A001' }),
      saved({
        id: 'other',
        name: '许荆晶',
        memberId: 'B002',
        publicKeys: ['key-c'],
        endpoint: 'ws://10.138.18.28:6768'
      })
    ])
    expect(plan).toEqual({
      action: 'update',
      environmentId: 'old',
      removeEnvironmentIds: [],
      memberId: 'A001'
    })
    const manual = saved({
      id: 'manual',
      managed: false,
      accessMode: 'full',
      publicKeys: [published.publicKeyB64],
      deviceToken: published.deviceToken
    })
    expect(
      planTeamHostRefresh(member, published, [saved({ id: 'old', memberId: 'A001' }), manual])
    ).toMatchObject({
      action: 'conflict',
      environmentId: null,
      removeEnvironmentIds: []
    })
  })

  it('refreshes only the address of a unique legacy personal pairing on explicit refresh', () => {
    const personal = saved({
      id: 'personal',
      managed: false,
      accessMode: undefined,
      publicKeys: [published.publicKeyB64],
      canRefreshAddress: true
    })
    const plan = (hosts: TeamSavedHost[], unique = true) =>
      planTeamHostRefresh(member, published, hosts, unique)
    expect(plan([personal])).toEqual({
      action: 'address',
      environmentId: personal.id,
      removeEnvironmentIds: [],
      memberId: member.member_id
    })
    expect(plan([{ ...personal, endpoint: published.endpoint }])).toMatchObject({
      action: 'skip',
      environmentId: null,
      removeEnvironmentIds: []
    })
    for (const overrides of [
      { canRefreshAddress: false },
      { accessMode: 'full' as const },
      { name: '另一人' },
      { endpoint: 'wss://example.com' },
      { publicKeys: ['key-b', 'key-c'] }
    ]) {
      expect(plan([{ ...personal, ...overrides }]).action).toBe('conflict')
    }
    expect(plan([personal], false).action).toBe('conflict')
    expect(plan([personal, { ...personal, id: 'copy' }]).action).toBe('conflict')
    expect(plan([personal, saved({ id: 'old', memberId: member.member_id })]).action).toBe(
      'conflict'
    )
    expect(plan([{ ...personal, publicKeys: ['other'] }]).action).toBe('add')
  })

  it('prefers team authentication across groups without rotating a working pairing on partial reads', () => {
    const ordinary = { offer: { ...published, accessMode: undefined, deviceToken: 'ordinary' } }
    const team = { offer: published }
    const another = { offer: { ...published, deviceToken: 'other-team' } }
    const owner = { host: member, ...team }
    const competing = { host: { ...member, member_id: 'B002' }, ...another }
    const other = { host: member, offer: { ...published, publicKeyB64: 'key-c' } }
    for (const entries of [
      [owner, competing],
      [competing, owner]
    ]) {
      const grouped = groupTeamHostOffers([...entries, other])
      expect(grouped.groups).toEqual([[other]])
      expect(grouped.conflicts).toHaveLength(1)
    }
    expect(
      groupTeamHostOffers([owner, { ...owner, host: { ...member, member_id: 'a001' } }]).groups
    ).toHaveLength(1)
    const legacy = saved({
      id: 'same-host',
      memberId: member.member_id,
      publicKeys: ['key-b'],
      deviceToken: 'ordinary',
      accessMode: undefined
    })
    const current = {
      ...legacy,
      accessMode: 'team-read' as const,
      deviceToken: published.deviceToken
    }
    for (const entries of [
      [ordinary, team],
      [team, ordinary]
    ]) {
      expect(selectTeamHostOffer(entries, [legacy], false)).toBe(team)
      expect(selectTeamHostOffer(entries, [legacy], true)).toBe('skip')
      expect(selectTeamHostOffer(entries, [saved({ id: 'other-host' })], true)).toBe(team)
    }
    const bound = {
      offer: { ...another.offer, teamBinding: { teamGroupId: 'b', memberId: member.member_id } }
    }
    expect(selectTeamHostOffer([team, bound], [current], false)).toBe(bound)
    expect(selectTeamHostOffer([another, team], [current], false)).toBe(team)
    expect(selectTeamHostOffer([team, another], [legacy], false)).toBe('conflict')
    expect(selectTeamHostOffer([ordinary], [current], false)).toBe('skip')
    expect(selectTeamHostOffer([another], [current], true)).toBe('skip')
    expect(planTeamHostRefresh(member, published, [{ ...legacy, accessMode: 'full' }]).action).toBe(
      'skip'
    )
  })

  it('updates the same pairing in place and drops the leftover team copy', () => {
    const plan = planTeamHostRefresh(
      member,
      { ...published, publicKeyB64: 'key-a', deviceToken: 'token-a' },
      [
        saved({ id: 'connected', managed: false, memberId: null }),
        saved({
          id: 'duplicate',
          memberId: 'A001',
          publicKeys: ['old-key'],
          endpoint: 'ws://169.254.239.57:6768'
        })
      ]
    )
    expect(plan.action).toBe('update')
    expect(plan.environmentId).toBe('connected')
    expect(plan.removeEnvironmentIds).toEqual(['duplicate'])

    const unrelated = planTeamHostRefresh(member, published, [
      saved({
        id: 'manual',
        name: '安迪',
        managed: false,
        memberId: null,
        publicKeys: ['key-lab']
      }),
      saved({ id: 'old-team-with-same-name' })
    ])
    expect(unrelated).toMatchObject({
      action: 'add',
      environmentId: null,
      removeEnvironmentIds: []
    })
  })
})

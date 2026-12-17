import { describe, expect, it } from 'vitest'
import type { TeamDirectory } from './team-directory'
import {
  classifyWelinkWaitPhase,
  resolveWelinkWaitState,
  TEAM_DIRECTORY_CACHE_MAX_ENTRIES,
  TEAM_DIRECTORY_CACHE_STORAGE_KEY,
  TeamDirectorySwrCache,
  WELINK_SLOW_THRESHOLD_MS,
  WELINK_VERY_SLOW_THRESHOLD_MS
} from './team-settings-loading'

function sampleDirectory(groupId = '966039232504320200', spaceId = '24780485'): TeamDirectory {
  return {
    schema_version: 1,
    team_group_id: groupId,
    team_space_id: spaceId,
    identity_source: 'welink-cli',
    hosts: [
      {
        member_id: 'y001',
        name: '尹力',
        member_type: 'owner',
        identity_source: 'welink-cli',
        orca_endpoint: 'orca://pair?code=demo'
      }
    ],
    projects: []
  }
}

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    }
  }
}

describe('team settings WeLink loading state machine', () => {
  it('transitions across fast, slow, and very-slow phases with WeLink attribution', () => {
    expect(classifyWelinkWaitPhase(0)).toBe('fast')
    expect(classifyWelinkWaitPhase(WELINK_SLOW_THRESHOLD_MS - 1)).toBe('fast')
    expect(classifyWelinkWaitPhase(WELINK_SLOW_THRESHOLD_MS)).toBe('slow')
    expect(classifyWelinkWaitPhase(WELINK_VERY_SLOW_THRESHOLD_MS - 1)).toBe('slow')
    expect(classifyWelinkWaitPhase(WELINK_VERY_SLOW_THRESHOLD_MS)).toBe('very-slow')

    const fast = resolveWelinkWaitState('initial-load', 400)
    expect(fast.phase).toBe('fast')
    expect(fast.tone).toBe('neutral')
    expect(fast.message).toContain('WeLink')

    const slow = resolveWelinkWaitState('initial-load', 2_500)
    expect(slow.phase).toBe('slow')
    expect(slow.tone).toBe('warm')
    expect(slow.message).toContain('WeLink 响应较慢')

    const verySlow = resolveWelinkWaitState('revalidate', 8_200)
    expect(verySlow.phase).toBe('very-slow')
    expect(verySlow.elapsedSeconds).toBe(8)
    expect(verySlow.tone).toBe('warm')
    expect(verySlow.message).toContain('已等待 8s')
    expect(verySlow.message).toContain('可继续浏览或随时关闭')
  })

  it('produces operation-specific attribution messages for save, switch, and group discovery', () => {
    expect(resolveWelinkWaitState('save', 0).message).toContain('正在写入 WeLink 群空间')
    expect(resolveWelinkWaitState('save', 3_000).message).toContain('WeLink 群空间响应较慢')
    expect(resolveWelinkWaitState('save', 7_000).message).toContain('已等待 7s')

    expect(resolveWelinkWaitState('switch', 0).message).toContain('WeLink')
    expect(resolveWelinkWaitState('group-list', 0).message).toContain('WeLink')
    expect(resolveWelinkWaitState('group-resolve', 2_200).message).toContain('WeLink 响应较慢')
  })
})

describe('TeamDirectorySwrCache', () => {
  it('persists entries across instances, respects maxAgeMs, and ignores corrupt storage', () => {
    const storage = createMemoryStorage()
    const cacheA = new TeamDirectorySwrCache()
    const dir = sampleDirectory()

    cacheA.write(
      dir.team_group_id,
      dir.team_space_id,
      { directory: dir, fileId: 'file-1', currentMemberId: 'y001' },
      { storage, now: 1_000 }
    )

    const cacheB = new TeamDirectorySwrCache()
    const hydrated = cacheB.read(dir.team_group_id, dir.team_space_id, {
      storage,
      now: 5_000,
      maxAgeMs: 10_000
    })
    expect(hydrated?.fileId).toBe('file-1')
    expect(hydrated?.currentMemberId).toBe('y001')
    expect(hydrated?.directory.hosts[0]?.name).toBe('尹力')

    const expired = cacheB.read(dir.team_group_id, dir.team_space_id, {
      storage,
      now: 20_000,
      maxAgeMs: 10_000
    })
    expect(expired).toBeNull()

    storage.setItem(TEAM_DIRECTORY_CACHE_STORAGE_KEY, '{corrupt-json')
    const cacheC = new TeamDirectorySwrCache()
    expect(cacheC.read(dir.team_group_id, dir.team_space_id, { storage })).toBeNull()
  })

  it('evicts oldest entries beyond capacity and supports explicit invalidation', () => {
    const storage = createMemoryStorage()
    const cache = new TeamDirectorySwrCache()

    for (let i = 0; i < TEAM_DIRECTORY_CACHE_MAX_ENTRIES + 3; i += 1) {
      const groupId = String(1000 + i)
      const spaceId = String(2000 + i)
      cache.write(
        groupId,
        spaceId,
        { directory: sampleDirectory(groupId, spaceId), fileId: `f-${i}`, currentMemberId: 'y001' },
        { storage, now: 1_000 + i * 10 }
      )
    }

    expect(cache.read('1000', '2000', { storage, now: 5_000 })).toBeNull()
    expect(
      cache.read(
        String(1000 + TEAM_DIRECTORY_CACHE_MAX_ENTRIES + 2),
        String(2000 + TEAM_DIRECTORY_CACHE_MAX_ENTRIES + 2),
        { storage, now: 5_000 }
      )?.fileId
    ).toBe(`f-${TEAM_DIRECTORY_CACHE_MAX_ENTRIES + 2}`)

    cache.invalidate(
      String(1000 + TEAM_DIRECTORY_CACHE_MAX_ENTRIES + 2),
      String(2000 + TEAM_DIRECTORY_CACHE_MAX_ENTRIES + 2),
      { storage }
    )
    expect(
      cache.read(
        String(1000 + TEAM_DIRECTORY_CACHE_MAX_ENTRIES + 2),
        String(2000 + TEAM_DIRECTORY_CACHE_MAX_ENTRIES + 2),
        { storage, now: 5_000 }
      )
    ).toBeNull()
  })
})

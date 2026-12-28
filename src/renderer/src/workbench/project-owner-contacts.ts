import type { TeamDirectory } from '../../../shared/team-directory'
import { teamDirectorySwrCache } from '../../../shared/team-settings-loading'
import { rememberedTeamBindings } from './team-hosts'
import { readCachedTeamDirectorySnapshots } from './use-team-directory-snapshots'

export type OwnerContactOption = {
  name: string
  memberId: string
  avatar?: string
}

/** Deduplicate and sort cached team directory members with usable display names. */
export function collectOwnerContactOptions(
  directories: readonly (Pick<TeamDirectory, 'hosts'> | undefined)[]
): OwnerContactOption[] {
  const byName = new Map<string, OwnerContactOption>()
  for (const directory of directories) {
    for (const host of directory?.hosts ?? []) {
      const name = host.name?.trim()
      if (!name) {
        continue
      }
      const key = name.toLowerCase()
      const existing = byName.get(key)
      if (!existing) {
        byName.set(key, {
          name,
          memberId: host.member_id,
          ...(host.avatar ? { avatar: host.avatar } : {})
        })
      } else if (!existing.avatar && host.avatar) {
        byName.set(key, { ...existing, avatar: host.avatar })
      }
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
}

/** Case-insensitive substring filter over cached team directory contacts. */
export function filterOwnerContactOptions(
  options: readonly OwnerContactOption[],
  query: string
): OwnerContactOption[] {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return [...options]
  }
  return options.filter(
    (option) =>
      option.name.toLowerCase().includes(needle) || option.memberId.toLowerCase().includes(needle)
  )
}

/**
 * Passive cache-only read of team directory members (memory snapshot + SWR localStorage).
 * Never invokes welink-cli or triggers network/IPC reads on focus or typing.
 */
export function readCachedOwnerContacts(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): OwnerContactOption[] {
  const directories: (Pick<TeamDirectory, 'hosts'> | undefined)[] = []
  for (const snapshot of readCachedTeamDirectorySnapshots()) {
    if (snapshot.directory?.hosts?.length) {
      directories.push(snapshot.directory)
    }
  }
  for (const binding of rememberedTeamBindings()) {
    const cached = teamDirectorySwrCache.read(binding.groupId, binding.spaceId, { storage })
    if (cached?.directory.hosts.length) {
      directories.push(cached.directory)
    }
  }
  return collectOwnerContactOptions(directories)
}

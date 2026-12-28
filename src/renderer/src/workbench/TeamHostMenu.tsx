import { useEffect, useRef, useState, type ReactNode } from 'react'
import { RefreshCw, Search } from 'lucide-react'
import {
  splitSshStatusMenuRows,
  type SshStatusMenuTarget
} from '@/components/status-bar/host-connections/ssh-status-menu-rows'
import {
  formatTeamDisplayName,
  refreshHostGroups,
  useHostGroups,
  type TeamBinding
} from './team-hosts'
import { formatTeamCollaborationError } from '../../../shared/team-collaboration-error'
import { readCachedTeamDirectorySnapshots } from './use-team-directory-snapshots'
import type { TeamHostSyncResult } from '../../../shared/team-directory'

function useGroupRefresh() {
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let current = true
    setBusy(true)
    setError('')
    void refreshHostGroups(retry === 0)
      .then((result) => {
        if (!current) {
          return
        }
        if (!result?.groups) {
          setError('未能更新群目录')
        } else {
          const reasons = [...new Set(result.directoryFailures ?? [])].slice(0, 3).join(' ')
          const syncError = result.failed ? hostFailures(result) : ''
          setError([reasons, syncError].filter(Boolean).join(' '))
        }
      })
      .catch((cause) => {
        if (current) {
          setError(formatTeamCollaborationError(cause, '请检查 WeLink 登录和网络后重试。'))
        }
      })
      .finally(() => {
        if (current) {
          setBusy(false)
        }
      })
    return () => {
      current = false
    }
  }, [retry])
  return { busy, error, refresh: () => setRetry((value) => value + 1) }
}

function hostFailures(result: TeamHostSyncResult): string {
  const reasons = {
    conflict: '无法确认主机归属',
    preserved: '旧主机仍在使用或已变更',
    save: '保存失败'
  }
  const details = result.failures
    ?.slice(0, 3)
    .map(({ name, reason }) => `${name}（${reasons[reason]}）`)
    .join('、')
  return `${result.failed} 台主机未同步。${details ?? ''} 请在「管理远程主机」核对。`
}

type Host = { id: string; label: string }
export function TeamHostMenu<T extends Host>({
  teams,
  search,
  setSearch,
  connected,
  inactive,
  targets,
  projectHostIds,
  renderHost,
  renderTarget,
  more
}: {
  teams: TeamBinding[]
  search: string
  setSearch: (query: string) => void
  connected: T[]
  inactive: T[]
  targets: SshStatusMenuTarget[]
  projectHostIds: Set<string>
  renderHost: (host: T) => ReactNode
  renderTarget: (target: SshStatusMenuTarget) => ReactNode
  more: (count: number) => ReactNode
}): React.JSX.Element {
  const [scope, setScope] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    // Wait for the dropdown's own initial focus handling.
    const frame = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])
  const query = search.trim().toLowerCase()
  const matches = (name: string) => name.toLowerCase().includes(query)
  const { busy, error, refresh } = useGroupRefresh()
  const groups = useHostGroups()
  const sources = new Map<string, { groups: Set<string>; names: Set<string> }>()
  const unregistered = new Map<string, { name: string; groups: Set<string> }>()
  const registered = new Set<string>()
  const failed: string[] = []
  const tabs = [
    { id: '', name: '全部' },
    ...teams.map((team) => ({ id: team.groupId, name: formatTeamDisplayName(team) })),
    { id: 'personal', name: '个人' }
  ]
  for (const team of teams) {
    const { groupId, spaceId } = team
    const group = groups.find((entry) => entry.groupId === groupId && entry.spaceId === spaceId)
    const cached =
      (!group || (group.failed && !group.revoked && !group.members.length)) &&
      readCachedTeamDirectorySnapshots().find(
        (entry) =>
          entry.binding.groupId === groupId &&
          entry.binding.spaceId === spaceId &&
          entry.currentMemberId &&
          entry.directory?.hosts.some(
            (host) => host.member_id.toLowerCase() === entry.currentMemberId?.toLowerCase()
          )
      )
    const name = formatTeamDisplayName(team)
    if (group?.failed) {
      failed.push(name)
    }
    const members =
      (!cached ? group?.members : undefined) ??
      (cached &&
        cached.directory?.hosts
          .filter((host) => host.member_id.toLowerCase() !== cached.currentMemberId?.toLowerCase())
          .map((host) => ({
            memberId: host.member_id,
            name: host.name,
            registered: Boolean(host.orca_endpoint),
            environmentIds:
              cached.environmentIdsByMember &&
              Object.hasOwn(cached.environmentIdsByMember, host.member_id)
                ? cached.environmentIdsByMember[host.member_id]
                : []
          })))
    for (const member of members || []) {
      const key = member.memberId.toLowerCase()
      const display = member.name || member.memberId
      for (const id of member.environmentIds) {
        const source = sources.get(id) ?? { groups: new Set<string>(), names: new Set<string>() }
        source.groups.add(groupId)
        source.names.add(display)
        sources.set(id, source)
      }
      if (scope && scope !== groupId) {
        continue
      }
      if (member.registered) {
        registered.add(key)
      } else if (query && matches(display)) {
        const entry = unregistered.get(key) ?? { name: display, groups: new Set<string>() }
        entry.groups.add(name)
        unregistered.set(key, entry)
      }
    }
  }
  const hostRows = (hosts: T[]) =>
    hosts.flatMap((host) => {
      const source = sources.get(host.id)
      if (scope && !(source ? source.groups.has(scope) : scope === 'personal')) {
        return []
      }
      if (!matches(host.label) && !Array.from(source?.names ?? []).some(matches)) {
        return []
      }
      const title = source
        ? tabs
            .filter((tab) => source.groups.has(tab.id))
            .map((tab) => tab.name)
            .join('、')
        : '个人'
      return [
        <div key={host.id} title={`${host.label} · ${title}`}>
          {renderHost(host)}
        </div>
      ]
    })
  const ssh = splitSshStatusMenuRows(
    !scope || scope === 'personal' ? targets.filter((target) => matches(target.label)) : [],
    { projectHostIds }
  )
  const rows = [
    ...hostRows(connected),
    ...ssh.connected.map(renderTarget),
    ...hostRows(inactive),
    ...ssh.inactive.map(renderTarget)
  ]
  const people = Array.from(unregistered).filter(([id]) => !registered.has(id))
  const warning = [failed.length ? `${failed.join('、')} 未更新。` : '', error].join('')
  return (
    <>
      <div className="flex items-center justify-between pl-2 text-xs font-medium">
        远程主机连接状态
        <button
          type="button"
          aria-label="刷新团队主机"
          title="刷新所有群的成员与主机"
          className="rounded p-2 hover:bg-accent"
          disabled={busy}
          onClick={refresh}
        >
          <RefreshCw className={busy ? 'size-3.5 animate-spin' : 'size-3.5'} />
        </button>
      </div>
      <label className="mx-2 mb-2 flex items-center gap-2 rounded-md border px-2 py-1 text-xs focus-within:border-ring">
        <Search className="size-3.5 text-muted-foreground" />
        <input
          ref={input}
          type="search"
          aria-label="搜索成员或主机"
          placeholder="搜索成员或主机"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') {
              event.stopPropagation()
            }
          }}
          className="min-w-0 flex-1 bg-transparent outline-none"
        />
      </label>
      {warning && (
        <div role="status" className="px-2 pb-2 text-xs break-words text-status-warning-text">
          {warning}{' '}
          <button type="button" className="underline" disabled={busy} onClick={refresh}>
            重试
          </button>
        </div>
      )}
      <div className="grid h-[min(180px,40vh)] grid-cols-[29%_minmax(0,1fr)] border-t pt-1 text-xs">
        <div
          role="tablist"
          aria-label="主机来源"
          aria-orientation="vertical"
          className="scrollbar-sleek overflow-y-auto border-r pr-1"
        >
          {tabs.map(({ id, name }, index) => (
            <button
              type="button"
              key={id}
              role="tab"
              aria-selected={scope === id}
              title={name}
              className="block w-full truncate rounded px-2 py-1.5 text-left text-muted-foreground hover:bg-accent/60 aria-selected:bg-accent aria-selected:font-medium aria-selected:text-accent-foreground"
              onClick={() => setScope(id)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  event.stopPropagation()
                  const next =
                    (index + (event.key === 'ArrowDown' ? 1 : -1) + tabs.length) % tabs.length
                  setScope(tabs[next].id)
                  event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
                }
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <div
          key={`${scope}:${query}`}
          role="tabpanel"
          className="scrollbar-sleek overflow-y-auto pl-1"
        >
          {rows}
          {more(ssh.hiddenIdleCount)}
          {people.map(([key, person]) => (
            <div
              key={key}
              title={Array.from(person.groups).join('、')}
              className="flex items-center justify-between gap-1 px-2 py-2"
            >
              <span className="truncate">{person.name}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                已入群 · 未登记主机
              </span>
            </div>
          ))}
          {!rows.length && !people.length && (
            <div className="p-4 text-center text-muted-foreground">
              {busy ? '正在更新…' : query ? '没有匹配的成员或主机' : '暂无主机'}
            </div>
          )}
        </div>
      </div>
    </>
  )
}

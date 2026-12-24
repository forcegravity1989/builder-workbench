import { useLayoutEffect, useState } from 'react'
import { Monitor, Search, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { teamDirectorySwrCache } from '../../../../shared/team-settings-loading'
import {
  formatTeamCollaborationError,
  resolveTeamCollaborationError
} from '../../../../shared/team-collaboration-error'
import { normalizeTeamName, isPlaceholderTeamName } from '../../../../shared/team-name'
import {
  rememberedTeamBinding,
  rememberedTeamBindings,
  rememberTeamBinding,
  syncTeamHosts
} from '../team-hosts'
import { useTeamGroupPicker, type TeamBindingSelection } from '../use-team-group-picker'
import { LaunchError } from './use-first-launch'
import type { LaunchTask } from './Projects'

type ResolveProps = { onResolving: (pending: boolean) => void }
function Groups({
  bind,
  onResolving
}: ResolveProps & { bind: (team: TeamBindingSelection) => void }) {
  const picker = useTeamGroupPicker((next) => {
    if (next) {
      bind(next)
    }
  })
  useLayoutEffect(() => {
    onResolving(picker.resolving)
    return () => onResolving(false)
  }, [onResolving, picker.resolving])
  const { listState, options } = picker
  if (listState.phase === 'failed') {
    return (
      <div className="item line spread" role="alert">
        无法读取 WeLink 群，请检查网络和 W3 登录状态。
        <Button variant="outline" onClick={picker.reload}>
          重新加载
        </Button>
      </div>
    )
  }
  if (listState.phase !== 'ready') {
    return <p className="empty">正在读取 WeLink 群…</p>
  }
  return (
    <fieldset disabled={picker.resolving}>
      <label className="line item">
        <Search />
        <input
          className="grow"
          placeholder="搜索 WeLink 群名称"
          aria-label="搜索 WeLink 群名称"
          value={picker.query}
          onChange={(e) => picker.setQuery(e.target.value)}
        />
      </label>
      {picker.resolveFailure && (
        <p className="item" role="alert">
          无法获取群信息，请检查登录状态后重新选择。
        </p>
      )}
      {picker.resolving && <p className="item">正在读取群信息…</p>}
      {options.map((space) => (
        <div key={space.spaceId} className="line item">
          <Users />
          <span className="grow">{space.name}</span>
          <Button variant="outline" onClick={() => picker.choose(space)}>
            绑定团队
          </Button>
        </div>
      ))}
      {!options.length && <p className="empty">没有匹配的群，请换个关键词。</p>}
    </fieldset>
  )
}
export function Team({
  run,
  busy,
  onResolving
}: ResolveProps & { run: LaunchTask; busy: boolean }) {
  const [team, setTeam] = useState(rememberedTeamBinding)
  const [switching, toggle] = useState(false)
  const storage = window.localStorage
  const [snapshot, setSnapshot] = useState(() =>
    team.groupId ? teamDirectorySwrCache.read(team.groupId, team.spaceId, { storage }) : null
  )
  function bind({ groupId, spaceId, name }: TeamBindingSelection) {
    void run('正在读取团队…', async () => {
      if (
        rememberedTeamBindings().some(
          (t) => t.groupId !== team.groupId && (t.groupId === groupId || t.spaceId === spaceId)
        )
      ) {
        throw new LaunchError('此 WeLink 群已绑定。')
      }
      const result = await window.api.teamCollaboration
        .readDirectory({
          groupId,
          spaceId,
          ...(team.groupId === groupId ? { refresh: true } : { switching: true }),
          resolveName: isPlaceholderTeamName(name, groupId)
        })
        .catch((cause) => {
          throw new LaunchError(
            formatTeamCollaborationError(
              cause,
              '无法读取团队目录，请检查网络、W3 登录状态和群权限后重试。'
            )
          )
        })
      const next = {
        directory: result.directory,
        fileId: result.fileId,
        currentMemberId: result.currentMemberId
      }
      teamDirectorySwrCache.write(groupId, spaceId, next, { storage })
      rememberTeamBinding(
        groupId,
        spaceId,
        normalizeTeamName(name, groupId) || normalizeTeamName(result.groupName, groupId)
      )
      const saved = rememberedTeamBinding()
      if (saved.groupId !== groupId || saved.spaceId !== spaceId) {
        throw new LaunchError('无法保存团队，请重试。')
      }
      setTeam(saved)
      setSnapshot({ ...next, cachedAt: Date.now() })
      toggle(false)
      const sync = await syncTeamHosts().catch((cause) => {
        const { reason } = resolveTeamCollaborationError(cause)
        throw new LaunchError(
          reason ? `团队已绑定，主机同步失败：${reason}` : '团队已绑定，主机同步失败，请重新加载。'
        )
      })
      if (sync?.failedTeams) {
        throw new LaunchError('团队已绑定，部分团队目录读取失败，请重新加载。')
      }
      if (sync?.failed) {
        throw new LaunchError(`团队已绑定，${sync.failed} 台主机同步失败，请重新加载。`)
      }
    })
  }
  const members = snapshot?.directory.hosts ?? []
  const bound = !!team.groupId && !switching
  return (
    <fieldset disabled={busy} className="bw-launch proposal">
      <div className="box">
        <div className="line row">
          <span className="badgeIcon">
            <Users />
          </span>
          <div className="grow">
            {bound ? team.name || '当前团队' : 'WeLink 群'}
            <p>
              {bound
                ? snapshot
                  ? `已绑定 · ${members.length} 位成员 · ${
                      members.filter((m) => m.host_id || m.orca_endpoint).length
                    } 台主机`
                  : '已绑定，请加载团队目录'
                : '搜索你所在的群，选择一个作为当前团队。'}
            </p>
          </div>
          {bound && (
            <Button variant="outline" onClick={() => bind(team)}>
              重新加载
            </Button>
          )}
          {team.groupId && (
            <Button variant="outline" onClick={() => toggle(!switching)}>
              {switching ? '取消更换' : '更换团队'}
            </Button>
          )}
        </div>
        {bound ? (
          members.map((m) => (
            <div className="item line" key={m.member_id}>
              <span className="avatar">{(m.name || m.member_id)[0]}</span>
              <strong className="grow">
                {m.name || m.member_id}
                {m.member_id === snapshot?.currentMemberId && '（我）'}
              </strong>
              <Monitor />
              {m.host_id || (m.orca_endpoint ? '已登记' : '暂无主机')}
            </div>
          ))
        ) : (
          <Groups bind={bind} onResolving={onResolving} />
        )}
      </div>
      <p>绑定只关联团队信息。连接主机需另行授权，建木模型配置保持不变。</p>
    </fieldset>
  )
}

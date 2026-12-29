import { useEffect, useState } from 'react'
import { useW3AccountStatus } from '@/components/settings/accounts/w3/use-w3-account-status'
import { getWeLinkSetupState } from '@/components/onboarding/WeLinkRow'
import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'
import type { PreloadedTeamDirectory } from '../../../../preload/api/team-collaboration-api'
import { TeamSettingsDialog } from '../TeamSettingsDialog'
import { TeamBindingForm } from '../TeamBindingForm'
import { Button } from '@/components/ui/button'
import { teamDirectorySwrCache } from '../../../../shared/team-settings-loading'
import {
  formatTeamCollaborationError,
  resolveTeamCollaborationError
} from '../../../../shared/team-collaboration-error'
import { normalizeTeamName, isPlaceholderTeamName } from '../../../../shared/team-name'
import {
  isTeamBound,
  rememberAdditionalTeamBinding,
  rememberedTeamBindings,
  rememberTeamBinding,
  syncTeamHosts
} from '../team-hosts'
import type { TeamBindingSelection } from '../use-team-group-picker'
import { LaunchError } from './use-first-launch'
import type { LaunchTask } from './Projects'

async function checkWeLink() {
  await appStoreActions.refreshPreflightStatus()
  const state = useAppStore.getState()
  return (
    !state.preflightStatusError &&
    getWeLinkSetupState(state.preflightStatus, state.preflightStatusLoading) === 'connected'
  )
}
export function Team({
  choices,
  setChoices,
  login,
  busy,
  run
}: {
  choices: TeamBindingSelection[]
  setChoices: (next: TeamBindingSelection[]) => void
  login: (id: 'w3' | 'integrations') => void
  busy: boolean
  run: LaunchTask
}) {
  const w3 = useW3AccountStatus()
  const status = useAppStore((s) => s.preflightStatus)
  const [memberSessionId] = useState(() => crypto.randomUUID())
  const [checked, setChecked] = useState(false)
  const [ready, setReady] = useState(false)
  const [teams, setTeams] = useState(rememberedTeamBindings)
  const [editing, setEditing] = useState<(typeof teams)[number] | null>(null)
  const [retry, setRetry] = useState(false)
  useEffect(() => {
    let active = true
    void checkWeLink()
      .catch(() => false)
      .then((ok) => {
        if (active) {
          setReady(ok)
          setChecked(true)
        }
      })
    return () => {
      active = false
    }
  }, [])
  const failed = useAppStore((s) => s.preflightStatusError)
  const connected = !failed && ready && getWeLinkSetupState(status, false) === 'connected'
  async function verify() {
    if ((await w3.refresh()).state !== 'signed-in') {
      setChoices([])
      throw new LaunchError('请先登录 W3。')
    }
    if (!(await checkWeLink().catch(() => false))) {
      setReady(false)
      setChoices([])
      throw new LaunchError('请重新检查 WeLink 登录。')
    }
  }
  async function sync(preloadedDirectories?: PreloadedTeamDirectory[]) {
    setRetry(true)
    const sync = await syncTeamHosts(
      preloadedDirectories?.length ? { preloadedDirectories } : undefined
    ).catch((cause) => {
      const { reason } = resolveTeamCollaborationError(cause)
      throw new LaunchError(
        reason ? `团队已绑定，主机同步失败：${reason}` : '团队已绑定，主机同步失败，请重新加载。'
      )
    })
    if (sync?.failedTeams) {
      throw new LaunchError('团队已绑定，部分团队目录读取失败，请重新加载。')
    }

    if (sync?.failed) {
      throw new LaunchError('团队已绑定，部分主机同步失败，请重试。')
    }
    setRetry(false)
  }
  async function bind() {
    await verify()
    const preloaded: PreloadedTeamDirectory[] = []
    for (const [index, { groupId, spaceId, name }] of choices.entries()) {
      if (isTeamBound(groupId, spaceId)) {
        throw new LaunchError('此群已绑定。')
      }
      const additional = rememberedTeamBindings().length > 0
      const storage = window.localStorage
      const result = await window.api.teamCollaboration
        .readDirectory({
          groupId,
          spaceId,
          memberSessionId,
          switching: true,
          ...(additional ? { preview: true } : {}),
          resolveName: isPlaceholderTeamName(name, groupId)
        })
        .catch((cause) => {
          throw new LaunchError(
            formatTeamCollaborationError(
              cause,
              '无法读取团队目录，请检查本机 welink-cli 登录状态、内网连接与群权限后重试。'
            )
          )
        })
      const next = {
        directory: result.directory,
        fileId: result.fileId,
        currentMemberId: result.currentMemberId
      }
      teamDirectorySwrCache.write(groupId, spaceId, next, { storage })
      preloaded.push({
        groupId,
        spaceId,
        directory: result.directory,
        currentMemberId: result.currentMemberId
      })

      const binding = {
        groupId,
        spaceId,
        name: normalizeTeamName(name, groupId) || normalizeTeamName(result.groupName, groupId)
      }
      if (additional) {
        rememberAdditionalTeamBinding(binding)
      } else {
        rememberTeamBinding(groupId, spaceId, binding.name)
      }
      const saved = rememberedTeamBindings()
      if (!saved.some((t) => t.groupId === groupId && t.spaceId === spaceId)) {
        throw new LaunchError('未能保存团队，请重试。')
      }
      setTeams(saved)
      setChoices(choices.slice(index + 1))
      setRetry(true)
    }
    await sync(preloaded)
  }
  const cancelSelection = choices.length > 0 && (
    <Button variant="outline" disabled={busy} onClick={() => setChoices([])}>
      取消选择
    </Button>
  )
  if (!w3.status || !checked) {
    return (
      <div className="space-y-3">
        <p>正在检查登录状态…</p>
        {cancelSelection}
      </div>
    )
  }
  if (w3.status.state !== 'signed-in' || !connected) {
    const needW3 = w3.status.state !== 'signed-in'
    return (
      <div className="space-y-3 rounded-xl border bg-card p-5 text-sm">
        <p>
          {needW3
            ? '登录 W3 后即可查看你加入的群。'
            : '请在集成设置中登录 WeLink，再回来绑定团队。'}
        </p>
        <Button disabled={busy} onClick={() => login(needW3 ? 'w3' : 'integrations')}>
          {needW3 ? '前往 W3 登录' : '前往集成设置登录 welink-cli'}
        </Button>
        {cancelSelection}
      </div>
    )
  }
  return (
    <div className="space-y-4 rounded-xl border bg-card p-5">
      {retry && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            void run('正在同步…', async () => {
              await verify()
              await sync()
            })
          }
        >
          重新同步主机
        </Button>
      )}
      {cancelSelection}
      <TeamBindingForm
        hideAuthStatus
        multiple
        selections={choices}
        onSelectionChange={setChoices}
        excludedSpaceIds={teams.map((t) => t.spaceId)}
        switching={false}
        editedLocally={false}
        failed={false}
        loading={busy}
        onCancel={() => setChoices([])}
        onSubmit={() => void run('正在绑定团队…', bind)}
      />
      {editing && (
        <TeamSettingsDialog
          open
          binding={editing}
          onOpenChange={(open) => {
            if (!open) {
              setEditing(null)
              setTeams(rememberedTeamBindings())
            }
          }}
        />
      )}
      {teams.length > 0 && (
        <ul aria-label="已绑定的团队" className="space-y-2 border-t pt-3 text-sm">
          {teams.map((team) => (
            <li key={team.groupId} className="flex items-baseline gap-2">
              <span className="shrink-0 text-muted-foreground">已绑定</span>
              <span className="min-w-0 break-words">{team.name || team.groupId}</span>
              <Button
                variant="outline"
                size="sm"
                className="ml-auto"
                disabled={busy}
                onClick={() => setEditing(team)}
              >
                配置远程连接地址
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

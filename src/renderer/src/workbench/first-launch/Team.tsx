import { useEffect, useState } from 'react'
import { useW3AccountStatus } from '@/components/settings/accounts/w3/use-w3-account-status'
import { IntegrationStatusPill } from '@/components/integrations/presentation/integration-status-pill'
import { getWeLinkSetupState } from '@/components/onboarding/WeLinkRow'
import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'
import type { PreloadedTeamDirectory } from '../../../../preload/api/team-collaboration-api'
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
  await appStoreActions.refreshPreflightStatus({ force: true })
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
        <div className="flex flex-wrap gap-2 text-xs">
          <IntegrationStatusPill tone={needW3 ? 'attention' : 'connected'}>
            客户端 W3：{needW3 ? '未登录' : '已登录'}
          </IntegrationStatusPill>
          <IntegrationStatusPill tone={connected ? 'connected' : 'attention'}>
            本机 welink-cli：{connected ? '已鉴权' : '未登录或未安装'}
          </IntegrationStatusPill>
        </div>
        <p>
          {needW3
            ? '客户端 W3 尚未登录（用于拉取可见群列表），请先完成 W3 登录。'
            : '客户端 W3 已登录，但本机 welink-cli 鉴权独立于 W3，请先前往集成设置完成 welink-cli 登录。'}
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
      {teams.map((t) => (
        <p key={t.groupId} className="text-sm">
          已绑定 · {t.name || t.groupId}
        </p>
      ))}
      {!!teams.length && (
        <p className="text-sm text-muted-foreground">绑定群不会自动分享本机链接。</p>
      )}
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
    </div>
  )
}

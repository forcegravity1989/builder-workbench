import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { openManagedStage } from './open-managed-workflow'
import { useEffect, type ReactNode } from 'react'
import { Copy, FolderSync, Link2 } from 'lucide-react'
import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import type { Repo } from '../../../shared/repository/repo-types'
import { projectPrefix } from '../../../shared/workbench/team-project'
import { cancelProjectIssue } from './shared-project-issue-return'
import {
  clearProjectLinkRequest,
  managedDisplayName,
  useProjectLinkRequest
} from './shared-project-versions'
import { useSharedProjectIssues } from './shared-project-issues'
import { useManagedProject } from './use-managed-project'
import { openManagedProject } from './project-destination'
import { recentProjectRepo } from './continue-project-work'
import { ProjectWallCard, type WallCardMode } from './ProjectWallCard'
import type { WallReadStatus } from './LiveProjectWallCard'
import type { TeamMemberAvatars } from './use-team-member-avatars'
import type { WallCardDisplay } from './wall-card-readings'
import { toSlotFromRows } from './workbench-wall-projects'

export function SharedProjectCard({
  id,
  name,
  mode,
  refresh,
  menu,
  linkKey,
  updateLinks,
  avatars,
  leave,
  onReadStatus,
  onContinue,
  switching
}: {
  id: string
  name: string
  mode: WallCardMode
  refresh: number
  menu?: ReactNode
  linkKey?: string
  updateLinks: (key: string, ids: string[] | null) => void
  avatars: TeamMemberAvatars
  leave(action: () => void): void
  onReadStatus(key: string, status: WallReadStatus | null): void
  onContinue(key: string, repo: Repo, ids: readonly string[]): void
  switching: string | null
}) {
  const confirm = useConfirmationDialog()
  const { data, owner, current, anchor, linkedRepos, failed, reload } = useManagedProject(
    id,
    refresh
  )
  const plan = data?.plans[0]
  const list = useSharedProjectIssues(id, plan?.version, refresh)
  const key = linkKey ?? projectPrefix + id
  const hasResult = Boolean(data) || failed
  const linkedIds = JSON.stringify([
    ...linkedRepos.map((repo) => repo.id),
    ...(owner ? [owner] : [])
  ])
  useEffect(() => {
    if (!linkKey || !hasResult) {
      return
    }
    updateLinks(linkKey, JSON.parse(linkedIds))
    return () => updateLinks(linkKey, null)
  }, [linkKey, updateLinks, linkedIds, hasResult])

  const request = useProjectLinkRequest()
  useEffect(() => {
    if (request?.projectId === id && data) {
      clearProjectLinkRequest()
      openManagedProject(id, 'link', undefined, request.identity)
    }
  }, [request, id, data])

  const taskProblem = list?.failures.join('、')
  const refreshing = !hasResult || Boolean(plan && !list)
  const problem = failed || Boolean(taskProblem)
  useEffect(() => {
    onReadStatus(key, { refreshing, failed: problem })
  }, [key, refreshing, problem, onReadStatus])
  useEffect(() => () => onReadStatus(key, null), [key, onReadStatus])

  const local = id.startsWith('local:')
  const readings: WallCardDisplay = !data
    ? failed
      ? {
          kind: 'unknown',
          reason: local ? '请检查本机项目资料后重试。' : '请核对 W3 登录和团队登记后重试。'
        }
      : { kind: 'loading' }
    : !plan
      ? { kind: 'empty' }
      : {
          kind: 'version',
          version: plan.version,
          goals: plan.goals.map((goal) => goal.title),
          plan: { label: '已归档' },
          acceptance: {
            label: data.files[`.bw/planning/${plan.version}/acceptance.json`] ? '已归档' : '未归档'
          },
          tasks:
            list && !taskProblem
              ? {
                  total: list.issues.length,
                  closed: list.issues.filter((row) => row.state.toLowerCase() === 'closed').length
                }
              : null,
          taskProblem
        }
  const rows = linkedRepos.length ? linkedRepos : anchor && (local || owner) ? [anchor] : []
  const primaryRepo = rows[0]
  const repoIds = rows.map((item) => item.id)
  const count = data?.manifest.repositories.length ?? 0
  const additions = current ? current.repositories.length - count : 0
  const navigate = (view: 'link' | 'update' | 'settings' | 'overview') =>
    leave(() => {
      cancelProjectIssue(id)
      openManagedProject(id, view)
    })
  const ownerName = data?.charter?.owner?.trim()
  return (
    <ProjectWallCard
      card={{
        displayName: (data && managedDisplayName(data)) || name,
        charter: data?.charter ?? null,
        ownerAvatar: ownerName ? avatars.avatarByName.get(ownerName) : undefined,
        hostTags: primaryRepo
          ? [
              {
                hostId: 'local',
                label: '本机',
                isLocal: true,
                online: null,
                avatar: avatars.localAvatar
              }
            ]
          : [],
        primaryRepo,
        readings,
        project: { key, repoIds, rows, slots: rows.map((row) => toSlotFromRows([row])) }
      }}
      mode={mode}
      switching={switching === key}
      configured={false}
      onOpen={(repo) => {
        const selected = repo ?? recentProjectRepo(rows)
        if (selected) {
          onContinue(key, selected, repoIds)
        } else {
          navigate('link')
        }
      }}
      onOverview={() => navigate('overview')}
      onConfigure={() => navigate(additions > 0 ? 'update' : 'settings')}
      onStage={(stage) => leave(() => openManagedStage(id, stage, plan?.version, confirm))}
      nativeMenu={owner ? menu : null}
      managed={{
        canConfigure: !!owner,
        retry: failed ? reload : undefined,
        menu: data && (
          <>
            <DropdownMenuItem onSelect={() => navigate('link')}>
              <Link2 />
              关联本地代码仓
            </DropdownMenuItem>
            {additions > 0 && (
              <DropdownMenuItem onSelect={() => navigate('update')}>
                <FolderSync />
                更新仓库清单
              </DropdownMenuItem>
            )}
            {!local && (
              <DropdownMenuItem
                onSelect={() =>
                  void navigator.clipboard.writeText(projectPrefix + id).then(
                    () => toast.success('已复制，可粘贴到项目墙搜索框打开。'),
                    () => toast.error('复制失败')
                  )
                }
              >
                <Copy />
                复制项目地址
              </DropdownMenuItem>
            )}
          </>
        ),
        identity: data && (
          <button
            type="button"
            className="pcard-members"
            onClick={() => navigate(additions > 0 ? 'update' : 'link')}
          >
            {additions > 0
              ? `更新仓库清单 (+${additions})`
              : linkedRepos.length
                ? `已关联 ${linkedRepos.length} / ${count} 仓`
                : `关联代码仓（${count}）`}
          </button>
        )
      }}
    />
  )
}

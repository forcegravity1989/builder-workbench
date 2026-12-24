import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { openManagedStage } from './open-managed-workflow'
import { useEffect, type ReactNode } from 'react'
import { Copy, FolderPlus } from 'lucide-react'
import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import type { Repo } from '../../../shared/repository/repo-types'
import { projectPrefix, projectRepositoryKey } from '../../../shared/workbench/team-project'
import { openProjectRepository } from './shared-project-issue-return'
import { managedDisplayName } from './shared-project-versions'
import { useSharedProjectIssues } from './shared-project-issues'
import { useManagedProject, useRepositoryUpdate } from './use-managed-project'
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
  cardKey,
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
  cardKey?: string
  avatars: TeamMemberAvatars
  leave(action: () => void): void
  onReadStatus(key: string, status: WallReadStatus | null): void
  onContinue(key: string, repo: Repo, ids: readonly string[]): void
  switching: string | null
}) {
  const confirm = useConfirmationDialog()
  const { data, owner, current, anchor, localRepos, failed, reload } = useManagedProject(
    id,
    refresh
  )
  const plan = data?.plans[0]
  const list = useSharedProjectIssues(id, plan?.version, refresh)
  const key = cardKey ?? projectPrefix + id
  const hasResult = Boolean(data) || failed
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
  const rows = localRepos.length ? localRepos : anchor && (local || owner) ? [anchor] : []
  const primaryRepo = rows[0]
  const repoIds = rows.map((item) => item.id)
  const { addressId, update } = useRepositoryUpdate(owner, current, refresh)
  const shareId = local ? addressId : id
  const additions = update?.additions.length ?? 0
  const available = new Map(rows.map((repo) => [projectRepositoryKey(repo), repo]))
  const missing = data?.manifest.repositories.filter((key) => !available.has(key)) ?? []
  const navigate = (view: 'update' | 'settings' | 'overview') =>
    leave(() => openManagedProject(id, view))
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
        project: {
          key,
          repoIds,
          rows,
          slots: [...available.values()].map((row) => toSlotFromRows([row]))
        }
      }}
      mode={mode}
      switching={switching === key}
      configured={false}
      onOpen={(repo) => {
        const selected = repo ?? recentProjectRepo(rows)
        if (selected) {
          onContinue(key, selected, repoIds)
        } else {
          navigate('overview')
        }
      }}
      onOverview={() => navigate('overview')}
      onConfigure={() => navigate('settings')}
      onStage={(stage) => leave(() => openManagedStage(id, stage, plan?.version, confirm))}
      nativeMenu={owner ? menu : null}
      managed={{
        canConfigure: !!owner,
        retry: failed ? reload : undefined,
        menu: data && (!!shareId || missing.length > 0) && (
          <>
            {missing.map((repository) => (
              <DropdownMenuItem
                key={repository}
                onSelect={() => leave(() => openProjectRepository(repository))}
              >
                <FolderPlus />
                打开或克隆 {repository}
              </DropdownMenuItem>
            ))}
            {shareId && (
              <DropdownMenuItem
                onSelect={() =>
                  void navigator.clipboard.writeText(projectPrefix + shareId).then(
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
        identity: additions > 0 && (
          <button type="button" className="pcard-members" onClick={() => navigate('update')}>
            更新仓库清单 (+{additions})
          </button>
        )
      }}
    />
  )
}

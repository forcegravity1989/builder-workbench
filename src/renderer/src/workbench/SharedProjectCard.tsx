import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { openManagedStage } from './open-managed-workflow'
import { useEffect, type ComponentProps, type ReactNode } from 'react'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { Repo } from '../../../shared/repository/repo-types'
import { projectPrefix, projectRepositoryKey } from '../../../shared/workbench/team-project'
import { editableProjectId, managedDisplayName } from './shared-project-versions'
import { useSharedProjectIssues } from './shared-project-issues'
import { useManagedProject } from './use-managed-project'
import { useRepositoryUpdateDialog } from './ProjectRepositoriesDialog'
import { openManagedProject } from './project-destination'
import { recentProjectRepo } from './continue-project-work'
import { ProjectSettingsRail } from './ProjectSettingsRail'
import { ManagedProvider } from './ManagedProjectContext'
import { ProjectWallCard, type WallCardMode, type CardHostTag } from './ProjectWallCard'
import type { WallReadStatus } from './LiveProjectWallCard'
import type { TeamMemberAvatars } from './use-team-member-avatars'
import { wallTaskCounts, type WallCardDisplay } from './wall-card-readings'
import { toSlotFromRows, unregisteredRepoAction } from './workbench-wall-projects'

export type WallSettingsTarget = { key: string; project?: { id: string; reload: () => void } }
type RailProps = Pick<
  ComponentProps<typeof ProjectSettingsRail>,
  'onClose' | 'discardRef' | 'onDirtyChange' | 'onBusyChange'
>

// Keep the rail mounted even when a name change or wall search hides its card.
export function ManagedWallSettings({
  project,
  ...props
}: RailProps & { project: NonNullable<WallSettingsTarget['project']> }) {
  const { id } = project
  const { data, anchor, owner, current, reload, failed } = useManagedProject(id)
  if (!data || !anchor || !owner || !current) {
    return (
      <aside className="wb-project-settings">
        <div className="wb-config-header">
          <span role="status">{failed ? '暂时无法读取项目信息。' : '正在读取项目信息…'}</span>
          <button type="button" onClick={props.onClose}>
            关闭
          </button>
        </div>
      </aside>
    )
  }
  return (
    <ManagedProvider
      id={id}
      data={data}
      owner={anchor}
      current={current}
      edit={() => {}}
      refresh={() => {
        reload()
        project.reload()
      }}
    >
      <ProjectSettingsRail {...props} repo={anchor} displayName={managedDisplayName(data)} />
    </ManagedProvider>
  )
}

const NO_SOURCES: (CardHostTag & { repo: Repo })[] = []
export function SharedProjectCard({
  id,
  name,
  mode,
  refresh,
  menu,
  folders,
  pairedSources = NO_SOURCES,
  cardKey,
  configuredKey,
  onConfigure,
  avatars,
  leave,
  onReadStatus,
  onContinue,
  onClone,
  switching
}: {
  id: string
  name: string
  mode: WallCardMode
  refresh: number
  menu?: ReactNode
  folders: Repo[]
  pairedSources?: (CardHostTag & { repo: Repo })[]
  cardKey?: string
  configuredKey?: string
  onConfigure(button: HTMLButtonElement, target: WallSettingsTarget): void
  avatars: TeamMemberAvatars
  leave(action: () => void): void
  onReadStatus(key: string, status: WallReadStatus | null): void
  onClone: ComponentProps<typeof ProjectWallCard>['onClone']
  onContinue(key: string, repo: Repo, ids: readonly string[]): void
  switching: string | null
}) {
  const confirm = useConfirmationDialog()
  const { data, owner, current, anchor, localRepos, syncStatus, failed, reload, retry } =
    useManagedProject(id, refresh)
  const plan = data?.plans[0]
  const list = useSharedProjectIssues(id, plan?.version, refresh + retry)
  const key = cardKey ?? projectPrefix + id
  const hasResult = Boolean(data) || failed
  const taskProblem = list?.failures.join('、')
  const refreshing = syncStatus === 'pending' || !hasResult || Boolean(plan && !list)
  const problem = syncStatus === 'failed' || failed || Boolean(taskProblem)
  useEffect(() => {
    onReadStatus(key, { refreshing, failed: problem })
  }, [key, refreshing, problem, onReadStatus])
  useEffect(() => () => onReadStatus(key, null), [key, onReadStatus])

  const local = id.startsWith('local:')
  const readings: WallCardDisplay = !data
    ? failed
      ? {
          kind: 'unknown',
          reason:
            local && !id.startsWith('local:shared:')
              ? '请检查本机项目资料后重试。'
              : '请检查通用区连接后重试。'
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
              ? wallTaskCounts(
                  list.issues.map((task) => ({ kind: 'ready', reference: task.reference, task }))
                )
              : null,
          taskProblem
        }
  const localRows = [...localRepos, ...folders]
  if (
    anchor &&
    owner &&
    !owner.startsWith('shared:') &&
    !localRows.some((row) => row.id === anchor.id)
  ) {
    localRows.push(anchor)
  }
  const rows = [...localRows, ...pairedSources.map((source) => source.repo)]
  const primaryRepo = rows[0]
  const repoIds = [...new Set(rows.map((item) => item.id))]
  const { hint, open, dialog } = useRepositoryUpdateDialog(owner, current, refresh + retry, reload)
  const available = new Map(
    localRepos.map((repo) => [projectRepositoryKey(repo), toSlotFromRows([repo])])
  )
  // Folder members can be local source paths without separate Orca registrations.
  const nativeFolder = !!owner && !owner.startsWith('shared:')
  const repositories =
    data?.manifest.repositories.map(
      (key) => available.get(key) ?? unregisteredRepoAction(key, nativeFolder)
    ) ?? []
  const navigate = () => leave(() => openManagedProject(id))
  const ownerName = data?.charter?.owner?.trim()
  return (
    <>
      <ProjectWallCard
        card={{
          displayName: data ? managedDisplayName(data, name) : name,
          charter: data?.charter ?? null,
          ownerAvatar: ownerName ? avatars.avatarByName.get(ownerName) : undefined,
          hostTags: localRows.length
            ? [
                ...pairedSources,
                {
                  hostId: 'local',
                  label: '本机',
                  isLocal: true,
                  online: null,
                  avatar: avatars.localAvatar
                }
              ]
            : pairedSources,
          primaryRepo,
          readings,
          project: {
            key,
            repoIds,
            rows,
            slots: [...available.values()]
          }
        }}
        mode={mode}
        switching={switching === key}
        configured={configuredKey === key}
        onClone={onClone}
        onOpen={(repo) => {
          const selected = repo ?? recentProjectRepo(rows)
          if (selected) {
            // Paired hosts expose one multi-repo folder per project, not the local checkout list.
            onContinue(
              key,
              selected,
              !repo
                ? repoIds
                : getRepoExecutionHostId(repo) === 'local'
                  ? localRows.map((row) => row.id)
                  : [repo.id]
            )
          } else {
            toast('请先添加项目中的代码仓或连接项目所在主机，再打开工作区。')
          }
        }}
        onOverview={navigate}
        onConfigure={(button) =>
          onConfigure(button, { key, project: { id: editableProjectId(id), reload } })
        }
        onStage={(stage) => leave(() => openManagedStage(id, stage, plan?.version, confirm))}
        nativeMenu={owner ? menu : null}
        managed={{
          canConfigure: !!data,
          typeOwner: nativeFolder && anchor ? anchor : undefined,
          retry: failed || syncStatus === 'failed' ? reload : undefined,
          repositories,
          identity: open && (
            <button
              type="button"
              className="pcard-members"
              title={hint}
              aria-label={hint}
              onClick={open}
            >
              清单有差异
            </button>
          )
        }}
      />
      {dialog}
    </>
  )
}

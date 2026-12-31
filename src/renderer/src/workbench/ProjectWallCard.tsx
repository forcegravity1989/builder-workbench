import { ErrorDetails } from './error-feedback'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AlertCircle,
  CircleUserRound,
  Download,
  ExternalLink,
  FilePenLine,
  FolderGit2,
  LayoutDashboard,
  LoaderCircle
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  getRepoExecutionHostId,
  parseExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { WorkbenchIconButton } from './WorkbenchIconButton'
import { WallSourceAvatarGroup } from './WallSourceAvatarGroup'
import type { ProjectCharter } from './project-charter'
import type { WallCardDisplay, WallCardReadings } from './wall-card-readings'
import type { VersionWorkflowProgress } from './version-workflow-progress'
import {
  wallProjectTypeRows,
  type WallProject,
  type WallRepoAction
} from './workbench-wall-projects'

export type WallCardMode = 'compact' | 'detail'
export type CardHostTag = {
  hostId: string
  label: string
  online: boolean | null
  isLocal: boolean
  avatar?: string
}
export type WallCardView = {
  project: WallProject
  displayName: string
  charter: ProjectCharter | null
  ownerAvatar?: string
  readings: WallCardReadings
  hostTags: CardHostTag[]
  primaryRepo: Repo
}

// Team members can read a project before they have any checkout. Only
// native cards require a primary repo and a host-specific version catalog.
type DisplayCard = Pick<WallCardView, 'displayName' | 'charter' | 'ownerAvatar' | 'hostTags'> & {
  project: Pick<WallProject, 'key' | 'rows' | 'repoIds' | 'group' | 'slots'>
  readings: WallCardDisplay
  primaryRepo?: Repo
}
function OwnerAvatar({ avatar }: { avatar?: string }) {
  const [failedUrl, setFailedUrl] = useState<string | undefined>()
  if (avatar && failedUrl !== avatar) {
    return <img src={avatar} alt="" onError={() => setFailedUrl(avatar)} />
  }
  return <CircleUserRound size={22} />
}
function WorkflowProgress({ progress }: { progress: VersionWorkflowProgress }) {
  const { archive, label } = progress
  return <strong title={archive?.label}>{label}</strong>
}

function workflowProblem(progress: VersionWorkflowProgress): string | undefined {
  return (
    progress.reason ??
    (progress.archive?.status?.state === 'unknown' ? progress.archive.status.reason : undefined)
  )
}

export function ProjectWallCard({
  card,
  mode = 'detail',
  switching,
  configured,
  onOpen,
  onOverview,
  onConfigure,
  onStage,
  onClone,
  nativeMenu,
  managed,
  revealMembers,
  onMembersRevealed,
  repoMenu
}: {
  card: DisplayCard
  managed?: {
    repositories: WallRepoAction[]
    identity: ReactNode
    canConfigure: boolean
    typeOwner?: Repo
    retry?: () => void
  }
  mode?: WallCardMode
  switching: boolean
  configured: boolean
  onOpen(repo?: Repo, filterRepoIds?: readonly string[]): void
  onOverview(): void
  onClone?(slot: WallRepoAction): void
  onConfigure(trigger: HTMLButtonElement): void
  onStage(stage: 'plan' | 'tasks' | 'acceptance'): void
  nativeMenu: ReactNode
  revealMembers?: object
  onMembersRevealed?: () => void
  repoMenu?(repo: Repo): ReactNode
}) {
  const { readings, project, primaryRepo } = card
  const typeRows = managed
    ? managed.typeOwner
      ? [managed.typeOwner]
      : []
    : wallProjectTypeRows(project)
  const canShare = typeRows.some(
    (row) =>
      row.projectVisibility !== 'team' &&
      parseExecutionHostId(getRepoExecutionHostId(row))?.kind !== 'runtime'
  )
  const folder = !managed && primaryRepo?.kind === 'folder'
  const membersTrigger = useRef<HTMLButtonElement>(null)
  const [membersOpen, setMembersOpen] = useState(false)
  useEffect(() => {
    if (revealMembers) {
      membersTrigger.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [revealMembers])
  const identifiedVersion =
    readings.kind === 'version'
      ? readings.sourceLabel
        ? `${readings.version} · ${readings.sourceLabel}`
        : readings.version
      : readings.kind === 'unknown'
        ? readings.version
        : undefined
  const versionStatus =
    readings.kind === 'loading'
      ? '正在读取版本…'
      : readings.kind === 'unknown'
        ? managed
          ? '暂不可读'
          : '无'
        : readings.kind === 'empty' && managed
          ? '尚无正式版本'
          : null
  const goals = readings.kind === 'version' ? readings.goals : []
  const brief = !goals.length ? card.charter?.brief?.trim() : undefined
  const repositories = managed?.repositories ?? project.slots
  const openRepository = (slot: WallRepoAction) => {
    if (slot?.href) {
      void window.api.shell.openUrl(slot.href)
    } else if (slot.repo && getRepoExecutionHostId(slot.repo) === 'local') {
      void window.api.shell.openPath(slot.repo.path, getRepoExecutionHostId(slot.repo))
    }
  }
  const repoAction = (
    label: string,
    icon: ReactNode,
    disabled: (slot: WallRepoAction) => boolean,
    run: (slot: WallRepoAction) => void
  ) => {
    if (repositories.length === 1) {
      const slot = repositories[0]
      return (
        <DropdownMenuItem disabled={disabled(slot)} onSelect={() => run(slot)}>
          {icon}
          {label}
        </DropdownMenuItem>
      )
    }
    return (
      repositories.length > 1 && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            {icon}
            {label}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {repositories.map((slot) => (
              <DropdownMenuItem
                key={slot.repo ? `${getRepoExecutionHostId(slot.repo)}:${slot.repo.id}` : slot.name}
                disabled={disabled(slot)}
                onSelect={() => run(slot)}
              >
                <span className="max-w-72 truncate" title={slot.name}>
                  {slot.name}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )
    )
  }
  return (
    <article
      className={`pcard${configured ? ' is-configured' : ''}`}
      data-card-mode={mode}
      data-workbench-project-id={primaryRepo?.id ?? project.key}
      data-workbench-project-key={project.key}
    >
      <div className="pcard-top">
        <button
          type="button"
          className="pcard-name"
          data-contextual-tour-target="workbench-wall-project"
          title={card.displayName}
          disabled={
            switching ||
            (!!managed &&
              !primaryRepo &&
              (readings.kind === 'loading' || readings.kind === 'unknown'))
          }
          onClick={() => onOpen(undefined, project.repoIds)}
        >
          {card.displayName}
        </button>
        <div className="pcard-actions">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <WorkbenchIconButton
                label="代码仓操作"
                icon={FolderGit2}
                disabled={!repositories.length}
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {repoAction(
                repositories.length === 1 && repositories[0].repo?.kind === 'folder'
                  ? '打开文件夹'
                  : '打开代码仓',
                <ExternalLink />,
                (slot) =>
                  !slot.href && (!slot.repo || getRepoExecutionHostId(slot.repo) !== 'local'),
                openRepository
              )}
              {repoAction(
                '克隆到本机',
                <Download />,
                (slot) => !slot.remoteUrl || slot.hostIds.includes('local'),
                (slot) => onClone?.(slot)
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <WorkbenchIconButton
            label={folder ? '项目总览（普通文件夹不可用）' : '项目总览'}
            icon={LayoutDashboard}
            disabled={folder}
            onClick={onOverview}
            data-workbench-open-overview
            data-contextual-tour-target="workbench-wall-overview"
          />
          <WorkbenchIconButton
            label="项目设置与项目信息"
            icon={switching ? LoaderCircle : FilePenLine}
            aria-pressed={configured}
            disabled={managed && !managed.canConfigure}
            onClick={(event) => onConfigure(event.currentTarget)}
            data-contextual-tour-target={canShare ? 'workbench-wall-share' : undefined}
            data-workbench-edit-charter
          />
          {nativeMenu}
        </div>
      </div>
      <div className="pcard-identity">
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="pcard-person-avatar"
              aria-label="项目负责人"
              title={`项目负责人：${card.charter?.owner?.trim() || '未设置'}`}
            >
              <OwnerAvatar avatar={card.ownerAvatar} />
            </button>
          </PopoverTrigger>
          <PopoverContent className="p-3" align="start">
            项目负责人：{card.charter?.owner?.trim() || '未设置'}
          </PopoverContent>
        </Popover>
        <span className="pcard-owner-name" title={card.charter?.owner?.trim()}>
          {card.charter?.owner?.trim() || '—'}
        </span>
        <WallSourceAvatarGroup
          sources={card.hostTags.map((tag) => ({
            id: tag.hostId,
            label: tag.label,
            online: tag.online,
            avatar: tag.avatar,
            onOpen: () =>
              onOpen(project.rows.find((row) => getRepoExecutionHostId(row) === tag.hostId))
          }))}
        />
        {managed?.identity}
        {project.group && (
          <Popover
            open={membersOpen || Boolean(revealMembers)}
            onOpenChange={(open) => {
              setMembersOpen(open)
              if (!open && revealMembers) {
                onMembersRevealed?.()
              }
            }}
          >
            <PopoverTrigger asChild>
              <button ref={membersTrigger} type="button" className="pcard-members">
                成员
              </button>
            </PopoverTrigger>
            <PopoverContent
              className="pcard-member-list p-3"
              align="end"
              onFocusOutside={(event) => {
                const target = event.detail.originalEvent.target
                if (
                  revealMembers &&
                  target instanceof HTMLElement &&
                  target.matches('[data-wall-group-action]') &&
                  target.closest('.pcard') === membersTrigger.current?.closest('.pcard')
                ) {
                  event.preventDefault()
                }
              }}
            >
              {project.slots.map((member) => (
                <div key={`${getRepoExecutionHostId(member.repo)}:${member.repoId}`}>
                  <button type="button" onClick={() => onOpen(member.repo)}>
                    {member.name}
                  </button>
                  {repoMenu?.(member.repo)}
                </div>
              ))}
            </PopoverContent>
          </Popover>
        )}
      </div>
      <div className="pcard-version">
        <span className="pcard-version-value" title={identifiedVersion}>
          {identifiedVersion ?? '—'}
        </span>
        <span className="pcard-release" title="现有墙卡材料未提供发布日期">
          发布 —
        </span>
        {versionStatus && (
          <span
            className="pcard-muted"
            title={readings.kind === 'unknown' ? '读取失败；打开读取问题查看原因' : versionStatus}
          >
            {versionStatus}
          </span>
        )}
        {managed?.retry && (
          <button type="button" className="pcard-members" onClick={managed.retry}>
            重试
          </button>
        )}
        {(readings.kind === 'unknown' ||
          (readings.kind === 'version' &&
            (readings.taskProblem ||
              workflowProblem(readings.plan) ||
              workflowProblem(readings.acceptance)))) && (
          <Popover>
            <PopoverTrigger asChild>
              <WorkbenchIconButton label="查看读取问题" icon={AlertCircle} />
            </PopoverTrigger>
            <PopoverContent className="w-80 max-w-[calc(100vw-32px)] p-3" align="end">
              {readings.kind === 'version' && readings.taskProblem && (
                <ErrorDetails summary="任务读取详情" detail={readings.taskProblem} />
              )}
              {readings.kind === 'unknown' ? (
                <ErrorDetails summary="版本读取详情" detail={readings.reason} />
              ) : readings.kind === 'version' ? (
                (['plan', 'acceptance'] as const).map((workflow) => {
                  const detail = workflowProblem(readings[workflow])
                  return detail ? (
                    <ErrorDetails
                      key={workflow}
                      summary={workflow === 'plan' ? '计划读取详情' : '验收读取详情'}
                      detail={detail}
                    />
                  ) : null
                })
              ) : null}
            </PopoverContent>
          </Popover>
        )}
      </div>
      <div className="pcard-delivery">
        {goals.length > 0 ? (
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="pcard-goal-preview"
                aria-label={`查看全部 ${goals.length} 项目标`}
              >
                <ul>
                  {goals.slice(0, 2).map((title, index) => (
                    <li key={index} title={title}>
                      {title}
                    </li>
                  ))}
                </ul>
              </button>
            </PopoverTrigger>
            <PopoverContent className="pcard-goal-list p-3" align="start">
              <strong>{identifiedVersion} · 月度版本目标</strong>
              <ol>
                {goals.map((title, index) => (
                  <li key={index}>{title}</li>
                ))}
              </ol>
              <button type="button" className="pcard-members" onClick={() => onStage('plan')}>
                进入版本计划
              </button>
            </PopoverContent>
          </Popover>
        ) : brief ? (
          <p className="pcard-brief" title={brief}>
            {brief}
          </p>
        ) : null}
      </div>
      <div className="pcard-footer">
        <div className="pcard-stages">
          <button
            type="button"
            disabled={readings.kind !== 'version'}
            onClick={() => onStage('plan')}
          >
            <span>计划</span>
            {readings.kind === 'version' ? (
              <WorkflowProgress progress={readings.plan} />
            ) : (
              <strong>—</strong>
            )}
          </button>
          <button
            type="button"
            disabled={readings.kind !== 'version'}
            onClick={() => onStage('tasks')}
          >
            <span>任务</span>
            <strong>
              {readings.kind === 'version' && readings.tasks
                ? `${readings.tasks.closed} / ${readings.tasks.total}`
                : readings.kind === 'version' && readings.taskProblem
                  ? '未知'
                  : '—'}
            </strong>
          </button>
          <button
            type="button"
            disabled={readings.kind !== 'version'}
            onClick={() => onStage('acceptance')}
          >
            <span>验收</span>
            {readings.kind === 'version' ? (
              <WorkflowProgress progress={readings.acceptance} />
            ) : (
              <strong>—</strong>
            )}
          </button>
        </div>
      </div>
    </article>
  )
}

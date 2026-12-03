import { trackUsageAction } from './track-usage-action'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { FolderGit2, Plus } from 'lucide-react'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  useDropdownMenuClose
} from '@/components/ui/dropdown-menu'
import { useAppStore } from '@/store'
import type { Repo } from '../../../shared/repository/repo-types'
import { isGitRepoKind } from '../../../shared/repository/repo-kind'
import {
  getRepoExecutionHostId,
  parseExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type { ProjectGroup } from '../../../shared/project/groups/project-group-types'
import type { AddRepoGroupTarget } from '@/components/sidebar/project-admission/dialog/add-repo-dialog-types'
import { buildWallHostFact } from './wall-host-facts'
import { isWallRowVisible } from './workbench-wall-projects'

export function WallGroupRepositoryMenu({
  group,
  onAdded,
  guard
}: {
  group: ProjectGroup
  onAdded: (repo: Repo) => void
  guard: (action: () => void) => void
}) {
  const repos = useAppStore((state) => state.repos)
  const groups = useAppStore((state) => state.projectGroups)
  const closeMenu = useDropdownMenuClose()
  const hostId = getRepoExecutionHostId(group)
  const host = parseExecutionHostId(hostId)
  const remoteEnvironmentId = host?.kind === 'runtime' ? host.environmentId : null
  const readOnlyHost = useAppStore(
    (state) =>
      remoteEnvironmentId !== null &&
      (state.runtimeStatusByEnvironmentId.get(remoteEnvironmentId)?.status?.accessMode ===
        'team-read' ||
        state.runtimeEnvironments.some(
          (entry) => entry.id === remoteEnvironmentId && entry.accessMode === 'team-read'
        ))
  )
  const [open, setOpen] = useState(false)
  const [pendingRepo, setPendingRepo] = useState<Repo | null>(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const confirmRef = useRef<HTMLDivElement>(null)
  const selectedItemRef = useRef<HTMLDivElement>(null)
  const returnToListRef = useRef(false)
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(null)
  const groupsById = new Map(
    groups
      .filter((entry) => getRepoExecutionHostId(entry) === hostId)
      .map((entry) => [entry.id, entry])
  )
  const candidates = repos
    .filter(
      (repo) =>
        isGitRepoKind(repo) &&
        isWallRowVisible(repo) &&
        getRepoExecutionHostId(repo) === hostId &&
        repo.projectGroupId !== group.id
    )
    .sort((left, right) => left.displayName.localeCompare(right.displayName))
  const sourceName = pendingRepo?.projectGroupId
    ? (groupsById.get(pendingRepo.projectGroupId)?.name ?? '原项目组')
    : null

  useEffect(() => {
    if (pendingRepo) {
      confirmRef.current?.focus()
    } else if (returnToListRef.current) {
      selectedItemRef.current?.focus()
      returnToListRef.current = false
    }
  }, [pendingRepo])

  const move = async (repo: Repo): Promise<void> => {
    const state = useAppStore.getState()
    const current = state.repos.find(
      (row) => row.id === repo.id && getRepoExecutionHostId(row) === hostId
    )
    if (
      !current ||
      !state.projectGroups.some(
        (entry) => entry.id === group.id && getRepoExecutionHostId(entry) === hostId
      )
    ) {
      toast.error('无法加入项目组', { description: '请刷新项目墙后重试。' })
      return
    }
    if (current.projectGroupId === group.id) {
      closeMenu()
      onAdded(current)
      return
    }
    if ((current.projectGroupId ?? null) !== (repo.projectGroupId ?? null)) {
      if (current.projectGroupId) {
        setPendingRepo(current)
      } else {
        setPendingRepo(null)
        toast.info('仓库分组已变化，请重新选择。')
      }
      return
    }
    if (savingRef.current) {
      return
    }
    savingRef.current = true
    setSaving(true)
    try {
      if (await state.moveProjectToGroup(current, group.id)) {
        if (hostId !== 'local') {
          trackUsageAction('host.project_regroup', 'shared')
        }
        closeMenu()
        onAdded(current)
      } else {
        toast.error('无法加入项目组', { description: '请检查主机连接后重试。' })
      }
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const openAdmission = (): void => {
    closeMenu()
    guard(() => {
      const state = useAppStore.getState()
      const hostLabel = buildWallHostFact(
        hostId,
        state.runtimeEnvironments,
        state.runtimeStatusByEnvironmentId,
        state.sshTargetLabels
      ).label
      const target: AddRepoGroupTarget = {
        hostId,
        label: `${group.name} · ${hostLabel}`,
        onRepositoryAdded: async (repoId, resultHostId) => {
          const attach = async (): Promise<void> => {
            const currentState = useAppStore.getState()
            const repo = currentState.repos.find(
              (row) =>
                row.id === repoId &&
                getRepoExecutionHostId(row) === hostId &&
                (resultHostId === undefined || resultHostId === hostId)
            )
            const targetStillExists = currentState.projectGroups.some(
              (entry) => entry.id === group.id && getRepoExecutionHostId(entry) === hostId
            )
            if (!repo || !targetStillExists) {
              toast.error('仓库已登记，未加入项目组', {
                description: '请刷新项目墙后确认仓库和项目组。'
              })
            } else if (repo.projectGroupId && repo.projectGroupId !== group.id) {
              toast.info('仓库已属于其他项目组', {
                description: '请从目标组的仓库列表确认移组。'
              })
            } else if (
              repo.projectGroupId === group.id ||
              (await currentState.moveProjectToGroup(repo, group.id))
            ) {
              if (repo.projectGroupId !== group.id && hostId !== 'local') {
                trackUsageAction('host.project_regroup', 'shared')
              }
              if (isWallRowVisible(repo)) {
                onAdded(repo)
              } else {
                toast.success(`已将 ${repo.displayName} 加入 ${group.name}`, {
                  description: '这是所属主机上的个人项目。可在该主机上查看。'
                })
              }
            } else {
              toast.error('仓库已登记，未加入项目组', {
                action: { label: '重试归组', onClick: () => void attach() }
              })
            }
          }
          await attach()
        }
      }
      state.openModal('add-repo', { stayOnProjectWall: true, repoGroupTarget: target })
    })
  }
  return (
    <DropdownMenuSub
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setPendingRepo(null)
          setSelectedRepoId(null)
        }
      }}
    >
      <DropdownMenuSubTrigger>
        <Plus />
        添加代码仓库到此组
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        data-wall-group-repo-list
        className="w-64 max-w-[calc(100vw-1rem)]"
        scrollable
      >
        {pendingRepo && sourceName ? (
          <>
            <DropdownMenuLabel className="whitespace-normal break-words">
              将「{pendingRepo.displayName}」从「{sourceName}」移到「{group.name}」？
            </DropdownMenuLabel>
            <DropdownMenuItem
              ref={confirmRef}
              disabled={saving}
              onSelect={(event) => {
                event.preventDefault()
                void move(pendingRepo)
              }}
            >
              移入 {group.name}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={saving}
              onSelect={(event) => {
                event.preventDefault()
                returnToListRef.current = true
                setPendingRepo(null)
              }}
            >
              取消
            </DropdownMenuItem>
          </>
        ) : (
          <>
            {!candidates.length && (
              <DropdownMenuLabel className="text-muted-foreground">
                暂无可加入的已纳入仓库
              </DropdownMenuLabel>
            )}
            {candidates.map((repo, index) => (
              <DropdownMenuItem
                key={repo.id}
                ref={
                  (selectedRepoId ? repo.id === selectedRepoId : index === 0)
                    ? selectedItemRef
                    : undefined
                }
                disabled={saving}
                textValue={repo.displayName}
                onSelect={(event) => {
                  event.preventDefault()
                  if (repo.projectGroupId) {
                    setSelectedRepoId(repo.id)
                    setPendingRepo(repo)
                  } else {
                    void move(repo)
                  }
                }}
              >
                <FolderGit2 />
                <span className="min-w-0 grow">
                  <span className="block truncate" title={repo.displayName}>
                    {repo.displayName}
                  </span>
                  {repo.projectGroupId && (
                    <span className="block truncate text-xs text-muted-foreground">
                      当前在 {groupsById.get(repo.projectGroupId)?.name ?? '原项目组'}
                    </span>
                  )}
                </span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            {readOnlyHost && (
              <DropdownMenuLabel className="text-muted-foreground">
                请在所属主机上添加新仓库
              </DropdownMenuLabel>
            )}
            <DropdownMenuItem disabled={saving || readOnlyHost} onSelect={openAdmission}>
              <Plus />
              添加项目…
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

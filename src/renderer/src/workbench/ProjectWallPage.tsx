import { useWallNameFilter, useWallProjectLinks } from './use-wall-project-links'
import type { Repo } from '../../../shared/repository/repo-types'
import type { RuntimeEnvironmentStatus } from '../../../shared/remote-runtime/host-status/runtime-host-status'
import { useShallow } from '@/store/shallow'
import { notifyWorkbenchError } from './error-feedback'
import { toast } from 'sonner'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getVisibleOverlays } from '@/lib/overlay-interaction/visible-overlay'
import {
  isOverlayFocusSourceDismissed,
  subscribeOverlayFocusChanges
} from '@/lib/overlay-interaction/overlay-focus-ownership'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { createCloneEntryRequest } from '@/components/sidebar/project-admission/menu/launch-add-project-menu-action'
import { List, LoaderCircle, PanelsTopLeft, Plus, RefreshCw, X } from 'lucide-react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { WorkbenchIconButton } from './WorkbenchIconButton'
import { WorkbenchWallGuide } from './WorkbenchScreenGuide'
import { useWorkbenchScreenUsage } from './workbench-screen-usage'
import { ProjectSettingsRail } from './ProjectSettingsRail'
import { charterSourceKey } from './charter-snapshot'
import { useAppStore } from '@/store'
import { closeProjectPage, openAddProject } from './project-page-state'
import { continueProjectWork } from './continue-project-work'
import { isWallRowVisible, wallProjectTypeRows } from './workbench-wall-projects'
import { buildWallHostFact } from './wall-host-facts'
import { useWallCharters } from './use-wall-charters'
import { useTeamMemberAvatars } from './use-team-member-avatars'
import { ProjectWallTeamSettings } from './ProjectWallTeamSettings'
import type { WallCardMode, WallCardView } from './ProjectWallCard'
import { LiveProjectWallCard, type WallReadStatus } from './LiveProjectWallCard'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { nativeProjectManifest } from '../../../shared/workbench/team-project'
import {
  SharedProjectCard,
  ManagedWallSettings,
  type WallSettingsTarget
} from './SharedProjectCard'
import { useWallProjects } from './use-wall-projects'
import { useTeamDirectorySnapshots } from './use-team-directory-snapshots'
import { useTeamDirectoryRevision } from './team-hosts'
import { refreshProjectWall, useWallRefresh } from './wall-refresh'
import { useWallNativeProjectActions } from './wall-native-project-actions'
import './workbench-wall.css'
import './project-settings.css'

export function ProjectWallPage() {
  useWorkbenchScreenUsage('workbench-wall', true)
  const repos = useAppStore((s) => s.repos)
  const environments = useAppStore((s) => s.runtimeEnvironments)
  const sshLabels = useAppStore((s) => s.sshTargetLabels)
  const refresh = useWallRefresh()
  const { refreshing, partialRefresh, updatedAt } = refresh
  const [teamSettingsOpen, setTeamSettingsOpen] = useState(false)
  const [switching, setSwitching] = useState<string | null>(null)
  const [selected, setSelected] = useState<WallSettingsTarget | null>(null)
  const [query, setQuery] = useState('')
  const [location, setLocation] = useState('all')
  const [type, setType] = useState('all')
  const [cardMode, setCardMode] = useState<WallCardMode>('detail')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [leaveAction, setLeaveAction] = useState<(() => void) | null>(null)
  const discard = useRef<(() => void) | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const teams = useTeamDirectorySnapshots(teamSettingsOpen, refresh.allRevision)
  const projection = useAppStore(getProjectHostSetupProjectionFromState)
  const sections = useWallProjects({ location, type }, teams)
  const { byProject, folderSources, sharedRows, hasShared } = useWallProjectLinks(
    repos,
    teams,
    environments,
    location,
    type
  )
  const hasProjects = repos.some(isWallRowVisible) || hasShared
  const matches = useWallNameFilter(query)
  const visibleShared = sharedRows.filter((row) => matches(row.name, row.id))
  const projects = useMemo(() => sections.flatMap((section) => section.projects), [sections])
  const localAnchors = new Set<string>()
  if (location !== 'remote') {
    for (const row of visibleShared) {
      if (row.anchor) {
        localAnchors.add(row.anchor.id)
      }
      for (const id of byProject.get(row.id) ?? []) {
        localAnchors.add(id)
      }
    }
    for (const project of projects) {
      const anchor = project.rows[0]
      if (
        !anchor ||
        project.group ||
        anchor.kind !== 'folder' ||
        getRepoExecutionHostId(anchor) !== 'local' ||
        !matches(project.name, anchor)
      ) {
        continue
      }
      for (const id of byProject.get(`local:${anchor.id}`) ?? []) {
        localAnchors.add(id)
      }
    }
  }
  const statuses = useAppStore(
    useShallow((state) => {
      const byEnvironmentId = new Map<string, RuntimeEnvironmentStatus>()
      for (const hostId of [
        ...projects.flatMap((project) => project.hostIds),
        ...visibleShared.flatMap((row) => row.hosts.map(getRepoExecutionHostId))
      ]) {
        const host = parseExecutionHostId(hostId)
        if (host?.kind === 'runtime') {
          const status = state.runtimeStatusByEnvironmentId.get(host.environmentId)
          if (status) {
            byEnvironmentId.set(host.environmentId, status)
          }
        }
      }
      return byEnvironmentId
    })
  )
  const charters = useWallCharters(projects, refresh)
  const teamDirectoryRevision = useTeamDirectoryRevision()
  // Wall refresh and actual team-directory mutations reload avatars; merely opening or
  // closing the team settings dialog must not trigger redundant WeLink reads.
  const avatars = useTeamMemberAvatars(`${teamDirectoryRevision}|${updatedAt ?? ''}`)
  const { avatarByName, localAvatar } = avatars
  const [readStatuses, setReadStatuses] = useState<Record<string, WallReadStatus>>({})
  const onReadStatus = useCallback((key: string, status: WallReadStatus | null) => {
    setReadStatuses((current) => {
      const next = { ...current }
      if (status) {
        next[key] = status
      } else {
        delete next[key]
      }
      return next
    })
  }, [])
  const cardReadFailed =
    charters.failed || Object.values(readStatuses).some((status) => status.failed)
  const readingsRefreshing = Object.values(readStatuses).some((status) => status.refreshing)
  const hostTag = (hostId: string) => {
    const fact = buildWallHostFact(hostId, environments, statuses, sshLabels)
    return {
      ...fact,
      hostId,
      isLocal: hostId === 'local',
      avatar: hostId === 'local' ? localAvatar : avatarByName.get(fact.label)
    }
  }
  const cards: WallCardView[] = projects
    .filter(
      (project) =>
        project.group ||
        project.rows.some(
          (row) => getRepoExecutionHostId(row) !== 'local' || !localAnchors.has(row.id)
        )
    )
    .map((project) => {
      const charter = charters.values[project.key] ?? null
      const owner = charter?.owner?.trim()
      return {
        project,
        primaryRepo: project.rows[0],
        charter,
        ownerAvatar: owner ? avatarByName.get(owner) : undefined,
        displayName: project.group?.name || charter?.name?.trim() || project.name,
        readings: { kind: 'loading' },
        hostTags: project.hostIds.map(hostTag)
      }
    })
  const managed = selected?.project
  const selectedCard = managed
    ? undefined
    : cards.find((card) => card.project.key === selected?.key)
  const cancelMemberHandoff = useRef<(() => void) | null>(null)
  const leave = (action: () => void) => {
    if (busy) {
      return
    }
    // A new action, including a host filter change, supersedes any pending reveal.
    cancelMemberHandoff.current?.()
    if (dirty) {
      setLeaveAction(() => action)
    } else {
      action()
    }
  }
  const onContinue = (key: string, repo: Repo, ids: readonly string[]) =>
    leave(() => {
      setSwitching(key)
      void continueProjectWork(repo, ids)
        .catch((error) =>
          notifyWorkbenchError('无法打开项目', error, '检查项目来源和主机连接后重试。')
        )
        .finally(() => setSwitching(null))
    })
  const onConfigure = (button: HTMLButtonElement, target: WallSettingsTarget) =>
    leave(() => {
      trigger.current = button
      setSelected(target)
    })
  const railProps = {
    onClose: () =>
      leave(() => {
        setSelected(null)
        trigger.current?.focus()
      }),
    discardRef: discard,
    onDirtyChange: setDirty,
    onBusyChange: setBusy
  }
  const onClone = (slot: { remoteUrl: string | null }) =>
    leave(() => {
      if (slot.remoteUrl) {
        useAppStore.getState().openModal('add-repo', {
          entryRequest: createCloneEntryRequest(LOCAL_EXECUTION_HOST_ID, slot.remoteUrl)
        })
      }
    })
  const managedProps = {
    onClone,
    configuredKey: selected?.key,
    onConfigure,
    mode: cardMode,
    refresh: refresh.allRevision,
    avatars,
    leave,
    onReadStatus,
    onContinue,
    switching
  }
  const [memberReveal, setMemberReveal] = useState<{
    groupId: string
    hostId: string
    repoId: string
  } | null>(null)
  const clearMemberReveal = useCallback(() => setMemberReveal(null), [])
  useEffect(() => () => cancelMemberHandoff.current?.(), [])
  const revealAfterOverlaysClose = (target: NonNullable<typeof memberReveal>) => {
    cancelMemberHandoff.current?.()
    const sourceOverlays = getVisibleOverlays({ includeAriaHidden: true }).filter((element) =>
      element.matches(
        '[data-wall-group-menu], [data-wall-group-repo-list], [data-wall-group-admission]'
      )
    )
    let frame: number | null = null
    const deliver = () => {
      if (
        frame !== null ||
        sourceOverlays.some((element) => !isOverlayFocusSourceDismissed(element))
      ) {
        return
      }
      frame = requestAnimationFrame(() => {
        cancelMemberHandoff.current?.()
        setMemberReveal(target)
      })
    }
    const unsubscribe = subscribeOverlayFocusChanges(deliver)
    cancelMemberHandoff.current = () => {
      unsubscribe()
      if (frame !== null) {
        cancelAnimationFrame(frame)
      }
      cancelMemberHandoff.current = null
    }
    deliver()
  }
  const native = useWallNativeProjectActions(leave, (group, repo) => {
    toast.success(`已将 ${repo.displayName} 加入 ${group.name}`)
    setType((current) =>
      current === 'all' || current === (repo.projectVisibility ?? 'personal') ? current : 'all'
    )
    revealAfterOverlaysClose({
      groupId: group.id,
      hostId: getRepoExecutionHostId(group),
      repoId: repo.id
    })
  })
  const revealedCard =
    memberReveal &&
    cards.find(
      ({ project }) =>
        project.group?.id === memberReveal.groupId &&
        getRepoExecutionHostId(project.group) === memberReveal.hostId &&
        project.slots.some(({ repo }) => repo.id === memberReveal.repoId)
    )
  // A checkout represented elsewhere must not open a popover on a later host filter change.
  if (memberReveal && teams && !revealedCard) {
    setMemberReveal(null)
  }
  const hasFilters = Boolean(query.trim()) || location !== 'all' || type !== 'all'
  const filtered = cards.filter(
    (card) =>
      card === revealedCard ||
      matches(card.displayName, card.project.group ? undefined : card.primaryRepo)
  )
  return (
    <TooltipProvider>
      <div className="wb-wall-page" aria-label="项目墙" data-screen="wall">
        <main className="wb-wall">
          <header className="page-head">
            <div>
              <h1>项目墙 {teams && <small>{cards.length + sharedRows.length} 个项目</small>}</h1>
            </div>
            <div className="page-actions" role="group" aria-label="项目墙操作">
              <WorkbenchWallGuide enabled={!selected && !teamSettingsOpen && !leaveAction} />
              <WorkbenchIconButton
                label="刷新项目目录和墙卡信息"
                icon={refreshing ? LoaderCircle : RefreshCw}
                className={refreshing ? 'wb-icon-spin' : ''}
                disabled={refreshing}
                onClick={() => void refreshProjectWall()}
                data-workbench-refresh
              />
              <ProjectWallTeamSettings open={teamSettingsOpen} onOpenChange={setTeamSettingsOpen} />
              <WorkbenchIconButton
                label="添加项目"
                icon={Plus}
                onClick={() => leave(openAddProject)}
                data-workbench-onboard
              />
              <WorkbenchIconButton
                label="关闭项目墙"
                icon={X}
                onClick={() => leave(closeProjectPage)}
              />
            </div>
          </header>

          <div className="wallbar">
            <Input
              aria-label="搜索项目"
              placeholder="搜索项目"
              data-contextual-tour-target={
                filtered.length || !hasFilters ? 'workbench-wall-start' : undefined
              }
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div role="group" aria-label="项目来源">
              {[
                ['all', '全部'],
                ['local', '本机'],
                ['remote', '远程']
              ].map(([value, label]) => (
                <Button
                  key={value}
                  size="xs"
                  variant={location === value ? 'secondary' : 'ghost'}
                  aria-pressed={location === value}
                  onClick={() => leave(() => setLocation(value))}
                >
                  {label}
                </Button>
              ))}
            </div>
            <div role="group" aria-label="项目类型">
              {[
                ['all', '全部类型'],
                ['team', '团队'],
                ['personal', '个人']
              ].map(([value, label]) => (
                <Button
                  key={value}
                  size="xs"
                  variant={type === value ? 'secondary' : 'ghost'}
                  aria-pressed={type === value}
                  onClick={() => leave(() => setType(value))}
                >
                  {label}
                </Button>
              ))}
            </div>
            <div className="wall-display-modes" role="group" aria-label="卡片显示模式">
              <WorkbenchIconButton
                label="紧凑模式"
                icon={List}
                aria-pressed={cardMode === 'compact'}
                onClick={() => setCardMode('compact')}
              />
              <WorkbenchIconButton
                label="详情模式"
                icon={PanelsTopLeft}
                aria-pressed={cardMode === 'detail'}
                onClick={() => setCardMode('detail')}
              />
            </div>
            {teams?.some(({ failed }) => failed) && <span role="status">部分团队目录未更新</span>}
            <span
              title={
                partialRefresh
                  ? '部分主机未连接，保留上次读取结果；恢复连接后可刷新'
                  : cardReadFailed
                    ? '部分名片读取失败，保留已读结果，可点刷新重试'
                    : '刷新会重读已登记主机的项目、工作区及墙卡信息，不会更新代码仓'
              }
            >
              {refreshing
                ? '刷新中…'
                : partialRefresh
                  ? '部分主机未更新'
                  : cardReadFailed
                    ? '部分墙卡信息未更新'
                    : updatedAt && (charters.refreshing || readingsRefreshing)
                      ? '读取墙卡信息…'
                      : updatedAt
                        ? `目录刷新于 ${updatedAt}`
                        : ''}
            </span>
          </div>

          {!hasProjects ? (
            <div className="empty-center">
              <h2>从一个项目开始</h2>

              <p>打开已有文件夹、克隆代码仓，或新建项目。</p>
              <Button onClick={openAddProject} data-contextual-tour-target="workbench-wall-start">
                添加项目
              </Button>
            </div>
          ) : !teams ? (
            <div className="empty-center" role="status">
              正在读取团队项目…
            </div>
          ) : !filtered.length && !visibleShared.length ? (
            <div className="empty-center">
              <p>{hasFilters ? '没有匹配的项目' : '暂未读到项目，请刷新项目墙'}</p>
              {hasFilters && (
                <Button
                  variant="outline"
                  size="sm"
                  data-contextual-tour-target="workbench-wall-start"
                  onClick={() =>
                    leave(() => {
                      setQuery('')
                      setLocation('all')
                      setType('all')
                    })
                  }
                >
                  清除搜索和筛选
                </Button>
              )}
            </div>
          ) : (
            sections.map(({ id, label, projects: sectionProjects }) => {
              const keys = new Set(sectionProjects.map((project) => project.key))
              const published = visibleShared.filter((row) => row.section === id)
              const items = filtered.filter((card) => keys.has(card.project.key))
              return (
                items.length + published.length > 0 && (
                  <section className="wall-group" key={id}>
                    <h2>
                      {label} <small>{items.length + published.length}</small>
                    </h2>
                    <div className="wall-grid">
                      {published.map((row) => (
                        <SharedProjectCard
                          {...managedProps}
                          key={row.key}
                          id={row.id}
                          name={row.name}
                          folders={repos.filter((repo) => folderSources.get(repo.id) === row.id)}
                          pairedSources={row.hosts.map((repo) => ({
                            ...hostTag(getRepoExecutionHostId(repo)),
                            repo
                          }))}
                          cardKey={row.key}
                          menu={row.anchor ? native.repoMenu(row.anchor) : null}
                        />
                      ))}
                      {items.map((card) => {
                        const anchor = card.primaryRepo
                        const manifest =
                          !card.project.group &&
                          nativeProjectManifest(
                            anchor,
                            repos,
                            projection.projects,
                            projection.setups
                          )
                        if (manifest) {
                          return (
                            <SharedProjectCard
                              {...managedProps}
                              key={card.project.key}
                              folders={[anchor]}
                              id={folderSources.get(anchor.id) ?? `local:${anchor.id}`}
                              cardKey={`local:${anchor.id}`}
                              name={manifest.name}
                              menu={native.projectMenu(card.project)}
                            />
                          )
                        }
                        return (
                          <LiveProjectWallCard
                            key={card.project.key}
                            card={card}
                            mode={cardMode}
                            refresh={refresh}
                            leave={leave}
                            onReadStatus={onReadStatus}
                            switching={switching === card.project.key}
                            configured={selectedCard?.project.key === card.project.key}
                            nativeMenu={native.projectMenu(card.project)}
                            revealMembers={
                              card === revealedCard ? (memberReveal ?? undefined) : undefined
                            }
                            onMembersRevealed={clearMemberReveal}
                            repoMenu={native.repoMenu}
                            onClone={onClone}
                            onOpen={(repo = card.primaryRepo, filterRepoIds = [repo.id]) =>
                              onContinue(card.project.key, repo, filterRepoIds)
                            }
                            onConfigure={(button) => onConfigure(button, { key: card.project.key })}
                          />
                        )
                      })}
                    </div>
                  </section>
                )
              )
            })
          )}
        </main>
        {managed && <ManagedWallSettings key={managed.id} project={managed} {...railProps} />}
        {selectedCard && (
          <ProjectSettingsRail
            key={charterSourceKey(selectedCard.primaryRepo)}
            repo={selectedCard.primaryRepo}
            rows={wallProjectTypeRows(selectedCard.project)}
            displayName={selectedCard.displayName}
            {...railProps}
          />
        )}
        {native.dialogs}
        <Dialog
          open={leaveAction !== null}
          onOpenChange={(open) => {
            if (!open) {
              setLeaveAction(null)
            }
          }}
        >
          <DialogContent>
            <DialogTitle>还有未提交的修改</DialogTitle>
            <DialogDescription>离开当前设置会丢弃这些修改。</DialogDescription>
            <Button variant="ghost" onClick={() => setLeaveAction(null)}>
              继续编辑
            </Button>
            <Button
              onClick={() => {
                const action = leaveAction
                discard.current?.()
                setLeaveAction(null)
                setDirty(false)
                action?.()
              }}
            >
              丢弃并离开
            </Button>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  )
}

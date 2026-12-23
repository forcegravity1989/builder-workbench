import { useWallProjectLinks } from './use-wall-project-links'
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
import { isWallRowVisible } from './workbench-wall-projects'
import { buildWallHostFact } from './wall-host-facts'
import { useWallCharters } from './use-wall-charters'
import { useTeamMemberAvatars } from './use-team-member-avatars'
import { ProjectWallTeamSettings } from './ProjectWallTeamSettings'
import type { WallCardMode, WallCardView } from './ProjectWallCard'
import { LiveProjectWallCard, type WallReadStatus } from './LiveProjectWallCard'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { nativeProjectManifest, sharedProjectId } from '../../../shared/workbench/team-project'
import { forgetRegisteredLocalVersions, useProjectLinkAddress } from './shared-project-versions'
import { SharedProjectCard } from './SharedProjectCard'
import { useWallProjects } from './use-wall-projects'
import { useTeamDirectorySnapshots } from './use-team-directory-snapshots'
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
  const [selected, setSelected] = useState<string | null>(null)
  const requested = useProjectLinkAddress()
  const [search, setQuery] = useState('')
  const [location, setLocation] = useState('all')
  const [type, setType] = useState('all')
  // Route before an already mounted team card can consume the request and unmount.
  const [routed, setRouted] = useState<string | null>(null)
  const query = requested !== null && requested !== routed ? requested : search
  useEffect(() => {
    setRouted(requested)
    if (requested !== null) {
      setQuery(requested)
      setLocation('all')
      setType('all')
    }
  }, [requested])
  const [cardMode, setCardMode] = useState<WallCardMode>('detail')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [leaveAction, setLeaveAction] = useState<(() => void) | null>(null)
  const discard = useRef<(() => void) | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const address = sharedProjectId(query.trim())
  const teams = useTeamDirectorySnapshots(teamSettingsOpen, refresh.allRevision)
  const projection = useAppStore(getProjectHostSetupProjectionFromState)
  const sections = useWallProjects({ location, type }, teams)
  const { registeredAnchors, localAnchors, anchorFor, byProject, updateLinks } =
    useWallProjectLinks(repos)
  useEffect(() => {
    forgetRegisteredLocalVersions()
  }, [teams, teamSettingsOpen])
  const shared = new Map<
    string,
    { id: string; name: string; section: string; anchor?: (typeof repos)[number] }
  >()
  for (const team of teams ?? []) {
    for (const item of team.directory?.projects ?? []) {
      const id = sharedProjectId(item.repo_id)
      if (!id) {
        continue
      }
      const anchor =
        location === 'remote' || item.source?.member_id !== team.currentMemberId
          ? undefined
          : anchorFor(id)
      shared.set(`${team.binding.groupId}:${id}`, {
        id,
        name: item.name ?? '团队项目',
        section: team.binding.groupId,
        anchor
      })
    }
  }
  const hasProjects = repos.some(isWallRowVisible) || shared.size > 0 || Boolean(address)
  const sharedRows =
    type === 'personal' || address
      ? []
      : [...shared.values()].filter(
          (row) =>
            location !== 'local' || row.anchor || byProject[`${row.section}:${row.id}`]?.local
        )
  const visibleShared = sharedRows.filter((row) =>
    row.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  )
  if (location !== 'remote') {
    for (const row of visibleShared) {
      for (const linked of byProject[`${row.section}:${row.id}`]?.ids ?? []) {
        localAnchors.add(linked)
      }
    }
  }
  const projects = useMemo(() => sections.flatMap((section) => section.projects), [sections])
  const statuses = useAppStore(
    useShallow((state) => {
      const byEnvironmentId = new Map<string, RuntimeEnvironmentStatus>()
      for (const project of projects) {
        for (const hostId of project.hostIds) {
          const host = parseExecutionHostId(hostId)
          if (host?.kind === 'runtime') {
            const status = state.runtimeStatusByEnvironmentId.get(host.environmentId)
            if (status) {
              byEnvironmentId.set(host.environmentId, status)
            }
          }
        }
      }
      return byEnvironmentId
    })
  )
  const charters = useWallCharters(projects, refresh)
  // Wall refresh re-reads the directory per spec; avatars follow the same reload key
  // so a throttled mount read can recover on the next manual refresh.
  const { avatarByName, localAvatar } = useTeamMemberAvatars(
    `${teamSettingsOpen}|${updatedAt ?? ''}`
  )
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
  const cards: WallCardView[] = projects
    .filter(
      (project) =>
        project.group ||
        project.rows.length !== 1 ||
        getRepoExecutionHostId(project.rows[0]) !== 'local' ||
        !localAnchors.has(project.rows[0].id)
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
        hostTags: project.hostIds.map((hostId) => {
          const fact = buildWallHostFact(hostId, environments, statuses, sshLabels)
          return {
            ...fact,
            hostId,
            isLocal: hostId === 'local',
            avatar: hostId === 'local' ? localAvatar : avatarByName.get(fact.label)
          }
        })
      }
    })
  const selectedCard = cards.find((card) => card.project.key === selected)
  const leave = (action: () => void) => {
    if (busy) {
      return
    }
    if (dirty) {
      setLeaveAction(() => action)
    } else {
      action()
    }
  }
  const [memberReveal, setMemberReveal] = useState<{
    groupId: string
    hostId: string
    repoId: string
  } | null>(null)
  const clearMemberReveal = useCallback(() => setMemberReveal(null), [])
  const cancelMemberHandoff = useRef<(() => void) | null>(null)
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
        project.group &&
        project.rows.some(
          (row) =>
            row.id === memberReveal.repoId &&
            row.projectGroupId === memberReveal.groupId &&
            getRepoExecutionHostId(row) === memberReveal.hostId
        )
    )
  const hasFilters = Boolean(query.trim()) || location !== 'all' || type !== 'all'
  const filtered = cards.filter(
    (card) =>
      card === revealedCard ||
      card.displayName.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  )
  return (
    <TooltipProvider>
      <div className="wb-wall-page" aria-label="项目墙" data-screen="wall">
        <main className="wb-wall">
          <header className="page-head">
            <div>
              <h1>
                项目墙{' '}
                {teams && <small>{address ? 1 : cards.length + sharedRows.length} 个项目</small>}
              </h1>
            </div>
            <div className="page-actions" role="group" aria-label="项目墙操作">
              <WorkbenchWallGuide enabled={!selectedCard && !teamSettingsOpen && !leaveAction} />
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
              placeholder="搜索项目或粘贴项目地址"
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

          {address ? (
            <div className="wall-grid">
              <SharedProjectCard
                key={address}
                id={address}
                anchor={anchorFor(address)}
                name="团队项目"
                mode={cardMode}
                refresh={refresh.allRevision}
              />
            </div>
          ) : !hasProjects ? (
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
                          key={row.id}
                          id={row.id}
                          name={row.name}
                          linkKey={`${id}:${row.id}`}
                          updateLinks={updateLinks}
                          mode={cardMode}
                          anchor={row.anchor}
                          menu={row.anchor ? native.repoMenu(row.anchor) : null}
                          refresh={refresh.allRevision}
                        />
                      ))}
                      {items.map((card) => {
                        const anchor = card.primaryRepo
                        const manifest =
                          !card.project.group &&
                          !registeredAnchors.has(anchor.id) &&
                          nativeProjectManifest(
                            anchor,
                            repos,
                            projection.projects,
                            projection.setups
                          )
                        if (manifest) {
                          return (
                            <SharedProjectCard
                              key={card.project.key}
                              id={`local:${anchor.id}`}
                              linkKey={`local:${anchor.id}`}
                              updateLinks={updateLinks}
                              name={manifest.name}
                              mode={cardMode}
                              anchor={anchor}
                              menu={native.projectMenu(card.project)}
                              refresh={refresh.allRevision}
                              localManifest={JSON.stringify(manifest)}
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
                            onClone={(slot) =>
                              leave(() => {
                                if (slot.remoteUrl) {
                                  useAppStore.getState().openModal('add-repo', {
                                    entryRequest: createCloneEntryRequest(
                                      LOCAL_EXECUTION_HOST_ID,
                                      slot.remoteUrl
                                    )
                                  })
                                }
                              })
                            }
                            onOpen={(repo = card.primaryRepo, filterRepoIds = [repo.id]) =>
                              leave(() => {
                                setSwitching(card.project.key)
                                void continueProjectWork(repo, filterRepoIds)
                                  .catch((error) =>
                                    notifyWorkbenchError(
                                      '无法打开项目',
                                      error,
                                      '检查项目来源和主机连接后重试。'
                                    )
                                  )
                                  .finally(() => setSwitching(null))
                              })
                            }
                            onConfigure={(button) =>
                              leave(() => {
                                trigger.current = button
                                setSelected(card.project.key)
                                setDirty(false)
                              })
                            }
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
        {selectedCard && (
          <ProjectSettingsRail
            key={charterSourceKey(selectedCard.primaryRepo)}
            repo={selectedCard.primaryRepo}
            rows={selectedCard.project.rows}
            displayName={selectedCard.displayName}
            onClose={() =>
              leave(() => {
                setSelected(null)
                setDirty(false)
                trigger.current?.focus()
              })
            }
            discardRef={discard}
            onDirtyChange={setDirty}
            onBusyChange={setBusy}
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

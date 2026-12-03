import React from 'react'
import {
  BookOpen,
  CalendarClock,
  LayoutDashboard,
  LayoutGrid,
  List,
  PackageCheck
} from 'lucide-react'
import { useAppStore } from '@/store'
import { cn } from '@/lib/class-names'
import { SidebarSettingsHelpMenu } from '@/components/sidebar/chrome/SidebarSettingsHelpMenu'
import { SidebarTaskNavButton } from '@/components/sidebar/chrome/SidebarTaskNavButton'
import {
  WORKBENCH_RAIL_WIDTH,
  WORKSPACE_LIST_REGION_ID
} from '@/components/app-rail/app-rail-layout'
import { ActivityRailButton } from '@/components/app-rail/ActivityRailButton'
import { AppRailCustomizeMenu } from '@/components/app-rail/AppRailCustomizeMenu'
import {
  activateListRailItem,
  isListRailItemActive,
  navigateFromRail
} from '@/components/app-rail/app-rail-navigation'
import { setRailDestinationShown } from '@/components/app-rail/app-rail-destinations'
import { useWorkspaceListRegionPresent } from '@/components/app-rail/workspace-list-region-presence'
import { selectActivityInboxEnabled } from '@/lib/activity-center-enabled'
import { useTranslate } from '@/i18n/use-translate'
import { SshStatusSegment } from '@/components/status-bar/host-connections/SshStatusSegment'
import { TooltipProvider } from '@/components/ui/tooltip'
import { isWorkbenchShell } from './is-workbench-shell'
import {
  closeProjectPage,
  openKnowledgePage,
  openProjectOverview,
  openProjectWall,
  useProjectPage
} from './project-page-state'
import { useWorkbenchObjectContext } from './workbench-object-context'

type RailEntry = {
  id: string
  label: string
  icon: typeof LayoutDashboard
  active: boolean
  onSelect: () => void
}

function RailButton({ entry }: { entry: RailEntry }): React.JSX.Element {
  const Icon = entry.icon
  return (
    <button
      type="button"
      onClick={entry.onSelect}
      aria-label={entry.label}
      aria-current={entry.active ? 'page' : undefined}
      title={entry.label}
      className={cn(
        'relative grid size-10 place-items-center rounded-lg transition-colors',
        entry.active
          ? 'bg-worktree-sidebar-accent text-worktree-sidebar-foreground'
          : 'text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-accent'
      )}
    >
      {entry.active ? (
        <span
          aria-hidden
          className="absolute top-2.5 -left-3 bottom-2.5 w-0.5 rounded-full bg-worktree-sidebar-foreground"
        />
      ) : null}
      <Icon className="size-4.5" strokeWidth={entry.active ? 2.25 : 1.75} />
    </button>
  )
}

export function WorkbenchRail(): React.JSX.Element | null {
  const t = useTranslate()
  const activeView = useAppStore((s) => s.activeView)
  const activityInbox = useAppStore(selectActivityInboxEnabled)
  const activityActive = useAppStore((state) => isListRailItemActive(state, 'activity'))
  const sidebarOpen = useAppStore((state) => state.sidebarOpen)
  const listRegionPresent = useWorkspaceListRegionPresent()
  const showTasks = useAppStore((state) => state.settings?.showTasksButton !== false)
  const showAutomations = useAppStore((state) => state.settings?.showAutomationsButton !== false)
  const taskScope = useAppStore((s) => s.taskPageData.workbenchTaskScope ?? null)
  const openAutomationsPage = useAppStore((s) => s.openAutomationsPage)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const setSidebarBody = useAppStore((s) => s.setSidebarBody)
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen)
  const projectPage = useProjectPage()
  const objectContext = useWorkbenchObjectContext()

  if (!isWorkbenchShell()) {
    return null
  }

  const leaveProjectPage =
    (navigate: () => void): (() => void) =>
    () => {
      closeProjectPage()
      navigate()
    }

  const enterObjectContext = (): void => {
    setSidebarOpen(true)
    setSidebarBody('workspaces')
    if (objectContext) {
      return
    }
    closeProjectPage()
    setActiveView('terminal')
  }

  const entries: RailEntry[] = [
    {
      id: 'version-workspace',
      label: '版本工作区',
      icon: PackageCheck,
      active: objectContext && !(activityInbox && activityActive),
      onSelect: enterObjectContext
    },
    {
      id: 'overview',
      label: '项目总览',
      icon: LayoutDashboard,
      active:
        activeView === 'activity' &&
        (projectPage === null || projectPage.kind === 'project-overview'),
      onSelect: () => openProjectOverview()
    },
    {
      id: 'automations',
      label: '自动化',
      icon: CalendarClock,
      active: activeView === 'automations',
      onSelect: leaveProjectPage(openAutomationsPage)
    },
    {
      id: 'knowledge',
      label: '知识库',
      icon: BookOpen,
      active: activeView === 'space',
      onSelect: () => openKnowledgePage()
    }
  ]

  const customizeRows = [
    {
      id: 'tasks',
      label: t('auto.components.sidebar.SidebarNav.fee535205b', 'Tasks'),
      icon: <List className="size-3.5" aria-hidden />,
      shown: showTasks,
      onToggle: () => setRailDestinationShown('tasks', !showTasks)
    },
    {
      id: 'automations',
      label: t('auto.components.sidebar.SidebarNav.f323383e9a', 'Automations'),
      icon: <CalendarClock className="size-3.5" aria-hidden />,
      shown: showAutomations,
      onToggle: () => setRailDestinationShown('automations', !showAutomations)
    }
  ]

  return (
    <aside
      aria-label="Monica 导航"
      className="scrollbar-sleek flex min-h-0 flex-1 flex-col items-center overflow-y-auto border-r border-worktree-sidebar-border bg-worktree-sidebar py-2.5"
      style={{ width: WORKBENCH_RAIL_WIDTH }}
      data-workbench-rail
    >
      <button
        type="button"
        onClick={() => openProjectWall()}
        aria-label="项目墙"
        aria-current={projectPage?.kind === 'wall' ? 'page' : undefined}
        title="项目墙"
        className="mb-1 grid size-9 place-items-center rounded-[9px] bg-foreground text-background"
      >
        <LayoutGrid className="size-4" strokeWidth={2} />
      </button>
      <nav
        aria-label="Monica 导航"
        className="flex w-full flex-col items-center gap-1 border-t border-worktree-sidebar-border pt-2"
      >
        <RailButton entry={entries[0]} />
        {activityInbox ? (
          <ActivityRailButton
            active={activityActive}
            expanded={activityActive ? sidebarOpen : undefined}
            controls={activityActive && listRegionPresent ? WORKSPACE_LIST_REGION_ID : undefined}
            tabStop
            onClick={() => navigateFromRail(() => activateListRailItem(useAppStore, 'activity'))}
          />
        ) : null}
        <RailButton entry={entries[1]} />
        {showTasks ? (
          <SidebarTaskNavButton
            variant="workbench-rail"
            active={activeView === 'tasks' && !taskScope?.version}
            onBeforeNavigate={closeProjectPage}
          />
        ) : null}
        {showAutomations ? <RailButton entry={entries[2]} /> : null}
        <RailButton entry={entries[3]} />
        <AppRailCustomizeMenu rows={customizeRows} tabStop />
      </nav>
      <div className="flex-1" />
      <TooltipProvider delayDuration={400}>
        <div className="flex flex-col items-center gap-0.5 [&>div]:flex-col [&>div>button]:size-10 [&>div>button>svg]:size-4.5">
          <SshStatusSegment variant="rail" />
          <SidebarSettingsHelpMenu />
        </div>
      </TooltipProvider>
    </aside>
  )
}

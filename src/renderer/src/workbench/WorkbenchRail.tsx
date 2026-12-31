import { appStoreActions } from '@/store/actions'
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
import { APP_RAIL_WIDTH, WORKSPACE_LIST_REGION_ID } from '@/components/app-rail/app-rail-layout'
import { ActivityRailButton } from '@/components/app-rail/ActivityRailButton'
import { AppRailCustomizeMenu } from '@/components/app-rail/AppRailCustomizeMenu'
import { RevealCurrentRailButton } from '@/components/app-rail/RevealCurrentRailButton'
import { WorkspaceBoardRailButton } from '@/components/app-rail/WorkspaceBoardRailButton'
import { isWorkspaceBoardAvailable } from '../../../shared/settings/workspace-board-availability'
import {
  activateListRailItem,
  isListRailItemActive,
  navigateFromRail,
  returnToTerminalView
} from '@/components/app-rail/app-rail-navigation'
import { setRailDestinationShown } from '@/components/app-rail/app-rail-destinations'
import { useWorkspaceListRegionPresent } from '@/components/app-rail/workspace-list-region-presence'
import { selectActivityInboxEnabled } from '@/lib/activity-center-enabled'
import { useTranslate } from '@/i18n/use-translate'
import { SshStatusSegment } from '@/components/status-bar/host-connections/SshStatusSegment'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  closeProjectPage,
  openKnowledgePage,
  openProjectOverview,
  openProjectWall,
  useProjectPage
} from './project-page-state'
import { isWorkbenchObjectContext } from './workbench-object-context'
import { WorkbenchNavigationButton } from './WorkbenchNavigationButton'
import { WorkbenchFooterNavigation } from './WorkbenchFooterNavigation'
import './workbench-navigation.css'

type RailEntry = {
  id: string
  label: string
  icon: typeof LayoutDashboard
  active: boolean
  onSelect: () => void
}

function RailButton({
  entry,
  tooltipSide
}: {
  entry: RailEntry
  tooltipSide: 'top' | 'right'
}): React.JSX.Element {
  const Icon = entry.icon
  return (
    <WorkbenchNavigationButton
      onClick={entry.onSelect}
      label={entry.label}
      active={entry.active}
      tooltipSide={tooltipSide}
    >
      <Icon strokeWidth={entry.active ? 2.25 : 1.75} aria-hidden />
    </WorkbenchNavigationButton>
  )
}

export function WorkbenchRail({
  placement = 'rail',
  listVisible = false
}: {
  placement?: 'rail' | 'footer'
  listVisible?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const activeView = useAppStore((s) => s.activeView)
  const activityInbox = useAppStore(selectActivityInboxEnabled)
  const activityActive = useAppStore((state) => isListRailItemActive(state, 'activity'))
  const sidebarOpen = useAppStore((state) => state.sidebarOpen)
  const workspaceListInFront = useAppStore((state) => state.sidebarBody !== 'agents')
  const workspaceBoardAvailable = useAppStore((state) => isWorkspaceBoardAvailable(state.settings))
  const settingsButtonRef = React.useRef<HTMLButtonElement>(null)
  const focusFallback = React.useCallback(() => settingsButtonRef.current, [])
  const listRegionPresent = useWorkspaceListRegionPresent()
  const showTasks = useAppStore((state) => state.settings?.showTasksButton !== false)
  const showAutomations = useAppStore((state) => state.settings?.showAutomationsButton !== false)
  const taskScope = useAppStore((s) => s.taskPageData.workbenchTaskScope ?? null)
  const openAutomationsPage = appStoreActions.openAutomationsPage
  const setSidebarBody = appStoreActions.setSidebarBody
  const setSidebarOpen = appStoreActions.setSidebarOpen
  const projectPage = useProjectPage()
  const objectContext = useAppStore(isWorkbenchObjectContext)

  const leaveProjectPage =
    (navigate: () => void): (() => void) =>
    () => {
      closeProjectPage()
      navigate()
    }

  const enterObjectContext = (): void => {
    navigateFromRail(() => {
      if (!objectContext) {
        returnToTerminalView(useAppStore)
      }
      setSidebarOpen(true)
      setSidebarBody('workspaces')
    })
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

  const docked = placement === 'rail'
  const railStyle: React.CSSProperties & Record<'--workbench-rail-width', string> = {
    '--workbench-rail-width': `${APP_RAIL_WIDTH}px`
  }
  const workspaceToolsShown = docked && listVisible && workspaceListInFront
  const tooltipSide = docked ? 'right' : 'top'
  const navigation = (
    <nav
      aria-label="Monica 导航"
      className={cn('workbench-navigation', `workbench-navigation--${placement}`)}
      style={docked ? railStyle : undefined}
      data-workbench-rail={docked ? '' : undefined}
    >
      <RailButton
        tooltipSide={tooltipSide}
        entry={{
          id: 'project-wall',
          label: '项目墙',
          icon: LayoutGrid,
          active: projectPage?.kind === 'wall',
          onSelect: openProjectWall
        }}
      />
      <div className="workbench-navigation__destinations">
        <RailButton entry={entries[0]} tooltipSide={tooltipSide} />
        {activityInbox ? (
          <ActivityRailButton
            active={activityActive}
            expanded={activityActive ? sidebarOpen : undefined}
            controls={activityActive && listRegionPresent ? WORKSPACE_LIST_REGION_ID : undefined}
            tabStop
            onClick={() => navigateFromRail(() => activateListRailItem(useAppStore, 'activity'))}
          />
        ) : null}
        <RailButton entry={entries[1]} tooltipSide={tooltipSide} />
        {showTasks ? (
          <SidebarTaskNavButton
            variant="workbench-rail"
            active={activeView === 'tasks' && !taskScope?.version}
            onBeforeNavigate={closeProjectPage}
            tooltipSide={tooltipSide}
          />
        ) : null}
        {showAutomations ? <RailButton entry={entries[2]} tooltipSide={tooltipSide} /> : null}
        <RailButton entry={entries[3]} tooltipSide={tooltipSide} />
        <AppRailCustomizeMenu rows={customizeRows} tabStop />
      </div>
      <div className="workbench-navigation__utilities">
        {workspaceToolsShown ? (
          <>
            <RevealCurrentRailButton tabStop focusFallback={focusFallback} />
            {workspaceBoardAvailable ? (
              <WorkspaceBoardRailButton tabStop focusFallback={focusFallback} />
            ) : null}
          </>
        ) : null}
        <div className="flex" data-contextual-tour-target="workbench-wall-hosts">
          <SshStatusSegment variant="rail" railTooltipSide={tooltipSide} />
        </div>
        <SidebarSettingsHelpMenu settingsButtonRef={settingsButtonRef} />
      </div>
    </nav>
  )
  return (
    <TooltipProvider delayDuration={400}>
      {docked ? navigation : <WorkbenchFooterNavigation>{navigation}</WorkbenchFooterNavigation>}
    </TooltipProvider>
  )
}

import { TaskPageScopeHeader } from '@/workbench/TaskScopePanel'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import type { TaskPageComposerActionsModel } from './use-task-page-composer-actions'
import { cn } from '@/lib/class-names'
import { AlertCircle } from 'lucide-react'
import { TaskPageGitHubListChrome } from './github/listing/Filters'
import { WorkbenchGitHubFilters } from './github/listing/WorkbenchGitHubFilters'
import { TaskPageProviderFilters } from './ProviderFilters'
import { WorkbenchTaskFilterRow } from './WorkbenchTaskFilterRow'

function WorkbenchTaskPageListChrome({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element | null {
  const { taskSourceAvailabilityNotice, taskPageListChromeHidden, newIssueOpen } = model
  return (
    <div className={cn('flex-none flex flex-col gap-2', taskPageListChromeHidden && 'hidden')}>
      <section className="flex flex-col gap-2">
        <div className="flex flex-col gap-2">
          {taskSourceAvailabilityNotice ? (
            <div
              role="status"
              className="flex max-w-3xl items-center gap-2 rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
              title={taskSourceAvailabilityNotice.title}
            >
              <AlertCircle className="size-3.5 flex-none" />
              <span className="min-w-0 truncate">{taskSourceAvailabilityNotice.label}</span>
            </div>
          ) : null}

          <WorkbenchTaskFilterRow helpEnabled={!taskPageListChromeHidden && !newIssueOpen}>
            {model.taskSource === 'github' ? (
              model.githubMode === 'items' ? (
                <WorkbenchGitHubFilters model={model} />
              ) : null
            ) : (
              <TaskPageProviderFilters model={model} />
            )}
          </WorkbenchTaskFilterRow>
          <TaskPageScopeHeader model={model} />
        </div>
      </section>
    </div>
  )
}

type Props = { model: TaskPageComposerActionsModel }

export function TaskPageListChrome({ model }: Props): React.JSX.Element | null {
  if (isWorkbenchShell()) {
    return <WorkbenchTaskPageListChrome model={model} />
  }
  return (
    <div className={cn('flex shrink-0 flex-col', model.taskPageListChromeHidden && 'hidden')}>
      {model.taskSource === 'github' ? (
        <TaskPageGitHubListChrome model={model} />
      ) : (
        <TaskPageProviderFilters model={model} />
      )}
    </div>
  )
}

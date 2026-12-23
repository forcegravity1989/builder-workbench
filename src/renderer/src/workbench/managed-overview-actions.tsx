import { ChevronDown, FilePenLine, Link2, ListRestart, RefreshCw } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { ManagedProject } from './ManagedProjectContext'
import { openManagedProject } from './project-destination'
import { WorkbenchIconButton } from './WorkbenchIconButton'

export function ManagedOverviewActions({ project }: { project: ManagedProject }) {
  const { id, data, owner, current, edit, refresh } = project
  const additions =
    owner && current && current.repositories.length > data.manifest.repositories.length
  const draft =
    owner && current && !additions
      ? localStorage.getItem(`bw.project.draft.${data.project.associationKey}`)
      : null
  return (
    <>
      {draft && !data.plans.some((item) => item.version === draft) && (
        <button
          type="button"
          className="wb-btn wb-btn-secondary wb-btn-sm"
          onClick={() => edit('plan', draft)}
        >
          <FilePenLine size={14} aria-hidden />
          继续编辑 {draft} 工作稿
        </button>
      )}
      {data.plans.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm">
              版本总览 <ChevronDown size={14} aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {data.plans.map((plan) => (
              <DropdownMenuItem
                key={plan.cycleId}
                onSelect={() => openManagedProject(id, 'version', plan.version)}
              >
                {plan.version}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {additions && (
        <WorkbenchIconButton
          icon={ListRestart}
          label="更新仓库清单"
          onClick={() => openManagedProject(id, 'update')}
        />
      )}
      <WorkbenchIconButton
        icon={Link2}
        label="关联本地代码仓"
        onClick={() => openManagedProject(id, 'link')}
      />
      <WorkbenchIconButton icon={RefreshCw} label="刷新项目资料" onClick={refresh} />
    </>
  )
}

import { ArrowDownToLine, ChevronDown, FilePenLine, ListRestart } from 'lucide-react'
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
  const { id, data, owner, current, edit } = project
  const additions = project.hasRepositoryUpdate
  const draft =
    owner && current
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
    </>
  )
}

export function OverviewUpdateButton({
  managed,
  busy,
  disabled,
  onUpdate
}: {
  managed?: boolean
  busy: boolean
  disabled?: boolean
  onUpdate(): Promise<void>
}) {
  return (
    <button
      type="button"
      className="wb-btn wb-btn-secondary wb-btn-sm"
      disabled={busy || disabled}
      title={
        managed
          ? '更新项目资料，未提交到通用区时只刷新本机。不会修改业务代码仓。'
          : '把主检出快进到主干最新，并重读总览数据；快进不了会保持原样并说明原因'
      }
      onClick={() => void onUpdate()}
    >
      {busy ? (
        '正在更新…'
      ) : (
        <>
          <ArrowDownToLine size={14} aria-hidden="true" /> {managed ? '更新资料' : '更新代码'}
        </>
      )}
    </button>
  )
}

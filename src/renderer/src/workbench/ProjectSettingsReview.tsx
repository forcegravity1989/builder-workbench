import { useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  openProjectReviewSettings,
  ProjectReviewRoute,
  useProjectReviewDirection
} from './ProjectReviewDirection'
import type { ProjectReviewScope } from './project-review-direction-port'
import { CHARTER_BRANCH } from '../../../shared/workbench/project-charter'
import { CHARTER_LABELS, type ProjectCharter } from './project-charter'

type ReviewFields = {
  changes: readonly (keyof typeof CHARTER_LABELS)[]
  value: ProjectCharter
  localOnly: boolean
  archive?: boolean
  disabled?: boolean
  onConfirm(confirmation?: string): void
}

export function ProjectSettingsReviewSummary({
  changes,
  value,
  localOnly,
  archive,
  disabled,
  onConfirm
}: ReviewFields) {
  return (
    <>
      <strong>本次修改</strong>
      <ul>
        {changes.map((field) => (
          <li key={field}>
            {CHARTER_LABELS[field]}：{(value[field] ?? '').trim() || '留空'}
          </li>
        ))}
      </ul>
      {archive && (
        <p>{localOnly ? '归档后保存在本机。' : '归档后，持有项目地址的 W3 用户可查看这些资料。'}</p>
      )}
      <button
        type="button"
        className="wb-btn wb-btn-primary"
        disabled={disabled}
        onClick={() => onConfirm()}
      >
        {archive ? '确认归档' : localOnly ? '确认保存' : '确认提交'}
      </button>
    </>
  )
}

export function ProjectSettingsReview({
  value,
  changes,
  localOnly,
  archive,
  busy,
  disabled,
  onConfirm,
  scope
}: Omit<ReviewFields, 'value'> & {
  value: ProjectCharter | null
  busy: boolean
  scope?: ProjectReviewScope
}) {
  const [open, setOpen] = useState(false)
  const { direction, failure } = useProjectReviewDirection(scope, open && !localOnly)
  const routeError = failure ?? direction?.error
  const routePending = scope && !localOnly && !direction && !routeError
  const configure = () => {
    if (!scope) {
      return
    }
    setOpen(false)
    openProjectReviewSettings(scope)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="wb-btn wb-btn-primary" disabled={disabled}>
          {busy ? '提交中…' : archive ? '归档' : localOnly ? '保存' : '提交评审'}
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="确认项目信息变更"
        className="wb-ml-review max-h-[min(28rem,70vh)] overflow-auto scrollbar-sleek break-words"
        align="end"
      >
        {scope && direction && (
          <ProjectReviewRoute
            direction={direction}
            branch={CHARTER_BRANCH}
            onConfigure={() => {
              setOpen(false)
              openProjectReviewSettings(scope)
            }}
          />
        )}
        {routePending && <p role="status">正在核对提交方向…</p>}
        {routeError && (
          <p role="status">
            {routeError}{' '}
            <button type="button" className="underline" onClick={configure}>
              配置远端
            </button>
          </p>
        )}
        {value && (
          <ProjectSettingsReviewSummary
            changes={changes}
            value={value}
            localOnly={localOnly}
            archive={archive}
            disabled={disabled || Boolean(routePending || routeError)}
            onConfirm={() => {
              setOpen(false)
              onConfirm(direction?.confirmation)
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}

import { notifyWorkbenchError } from './error-feedback'
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { FilePenLine, Info, X } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  getRepoExecutionHostId,
  parseExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { WorkbenchIconButton } from './WorkbenchIconButton'
import { ProjectSettingsReview } from './ProjectSettingsReview'
import { ProjectCharterFields } from './ProjectCharterFields'
import { useProjectSettings } from './use-project-settings'
import { useManagedProject } from './ManagedProjectContext'
import { useManagedCharter } from './use-managed-charter'
import { CHARTER_LABELS } from './project-charter'
import { EDITABLE_CHARTER_FIELDS } from '../../../shared/workbench/project-charter-edit'
import { invalidateWallRepo } from './wall-refresh'
import { readCachedOwnerContacts } from './project-owner-contacts'
import { useTeamDirectoryRevision } from './team-hosts'
import './project-settings.css'

export function ProjectSettingsRail({
  repo,
  rows,
  displayName,
  startEditing = false,
  onClose,
  onDirtyChange,
  onBusyChange,
  onChanged,
  discardRef
}: {
  repo: Repo
  rows?: readonly Repo[]
  displayName: string
  startEditing?: boolean
  onClose(): void
  onDirtyChange(dirty: boolean): void
  onBusyChange(busy: boolean): void
  onChanged?(charterUpdated: boolean): void
  discardRef: RefObject<(() => void) | null>
}) {
  const managed = useManagedProject()
  const charter = useManagedCharter(managed?.owner?.id === repo.id ? managed : null)
  const repository = useProjectSettings(repo, (charterUpdated) => {
    if (charterUpdated) {
      invalidateWallRepo(repo)
    }
    onChanged?.(charterUpdated)
  })
  const model = charter ?? repository
  const dirty = charter?.unsaved ?? model.dirty
  const [editing, setEditing] = useState(startEditing)
  const [savingType, setSavingType] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const projectRows = useMemo(() => rows ?? [repo], [rows, repo])
  const ownRows = projectRows.filter(
    (row) => parseExecutionHostId(getRepoExecutionHostId(row))?.kind !== 'runtime'
  )
  const typeRows = ownRows.length ? ownRows : projectRows
  const visibility = typeRows.every((row) => row.projectVisibility === 'team') ? 'team' : 'personal'
  useEffect(() => {
    discardRef.current = model.discard
    return () => {
      discardRef.current = null
    }
  }, [discardRef, model.discard])
  useEffect(() => {
    onDirtyChange(dirty)
  }, [dirty, onDirtyChange])
  useEffect(() => {
    onBusyChange(model.busy || savingType)
  }, [model.busy, savingType, onBusyChange])
  useEffect(
    () => () => {
      onDirtyChange(false)
      onBusyChange(false)
    },
    [onDirtyChange, onBusyChange]
  )
  useEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('[data-close-config]')?.focus()
  }, [])
  const teamRevision = useTeamDirectoryRevision()
  const ownerOptions = useMemo(() => {
    void teamRevision
    return readCachedOwnerContacts()
  }, [teamRevision])
  const blocked = model.loading || !model.canEdit || Boolean(model.merged)
  const showEditor = editing && !blocked
  const changeType = async (value: string) => {
    if (!ownRows.length || savingType || (value !== 'personal' && value !== 'team')) {
      return
    }
    setSavingType(true)
    try {
      for (const row of ownRows) {
        const updated = await useAppStore
          .getState()
          .updateRepo(row.id, { projectVisibility: value }, { hostId: getRepoExecutionHostId(row) })
        if (!updated) {
          throw new Error('未能保存项目类型，请刷新项目墙后重试')
        }
      }
    } catch (error) {
      notifyWorkbenchError('项目类型未保存', error, '刷新项目墙后重试。')
    } finally {
      setSavingType(false)
    }
  }
  return (
    <aside
      ref={panel}
      className="wb-project-settings"
      aria-label={`${displayName} 项目设置`}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <header className="wb-config-header">
        <div>
          <span className="wb-config-eyebrow">项目设置</span>
          <h2>{displayName}</h2>
        </div>
        <WorkbenchIconButton
          data-close-config
          label="关闭项目设置"
          icon={X}
          onClick={onClose}
          disabled={model.busy || savingType}
        />
      </header>
      <div className="wb-config-scroll">
        {!charter && (
          <div className="wb-config-type">
            <label htmlFor="project-visibility">项目类型</label>
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" aria-label="项目类型说明">
                  <Info size={14} />
                </button>
              </TooltipTrigger>
              <TooltipContent>
                个人项目不显示在其他客户端的共享项目墙。此设置保存在项目所属主机，不提交评审。
              </TooltipContent>
            </Tooltip>
            <Select
              value={visibility}
              onValueChange={(value) => void changeType(value)}
              disabled={!ownRows.length || savingType}
            >
              <SelectTrigger id="project-visibility">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="personal">个人项目</SelectItem>
                <SelectItem value="team">团队项目</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
        {(charter || repo.kind !== 'folder') && (
          <section className="wb-config-section">
            <header className="wb-config-info-heading">
              <h3>项目信息</h3>
              <WorkbenchIconButton
                label={showEditor ? '收起编辑' : '编辑项目信息'}
                icon={FilePenLine}
                disabled={blocked || model.busy}
                onClick={() => setEditing(!editing)}
              />
            </header>
            <div className="wb-config-body">
              {charter?.error && (
                <p role="alert">
                  {charter.error}{' '}
                  <button
                    type="button"
                    disabled={model.busy}
                    className="underline"
                    onClick={charter.update}
                  >
                    {charter.unsaved ? '放弃未保存输入，重读工作稿' : '重读工作稿'}
                  </button>
                </p>
              )}
              {charter?.form && charter.dirty && !charter.unsaved && (
                <p role="status">正在编辑本机工作稿</p>
              )}
              {model.loading && !model.form ? (
                <p role="status">正在读取项目信息…</p>
              ) : (
                model.form &&
                (showEditor ? (
                  <ProjectCharterFields
                    value={model.form.value}
                    onEdit={model.edit}
                    disabled={model.busy || blocked}
                    ownerOptions={ownerOptions}
                  />
                ) : (
                  <dl className="wb-config-facts">
                    {EDITABLE_CHARTER_FIELDS.map((field) => (
                      <div key={field}>
                        <dt>{CHARTER_LABELS[field]}</dt>
                        <dd>{model.form!.value[field] || '—'}</dd>
                      </div>
                    ))}
                  </dl>
                ))
              )}
            </div>
          </section>
        )}
      </div>
      {(charter?.form || model.dirty || model.pending || model.merged) && (
        <footer className="wb-config-footer flex-wrap">
          {model.merged ? (
            <button
              type="button"
              className="wb-btn wb-btn-primary"
              disabled={model.busy}
              onClick={() => void model.update()}
            >
              {model.busy ? '更新中…' : '更新项目信息'}
            </button>
          ) : model.dirty || (charter && !model.pending) ? (
            <>
              {charter && (
                <>
                  <button
                    className="wb-btn wb-btn-ghost"
                    disabled={model.busy || !charter.form?.value.name.trim()}
                    type="button"
                    onClick={() => void charter.session()}
                  >
                    打开会话
                  </button>
                  <button
                    className="wb-btn wb-btn-ghost"
                    disabled={model.busy || !charter.form?.value.name.trim() || !charter.unsaved}
                    type="button"
                    onClick={() => void charter.save()}
                  >
                    保存工作稿
                  </button>
                </>
              )}
              <button
                type="button"
                className="wb-btn wb-btn-ghost"
                disabled={model.busy}
                onClick={model.discard}
              >
                {charter ? '还原' : '撤销修改'}
              </button>
              <ProjectSettingsReview
                scope={
                  !charter && getRepoExecutionHostId(repo) === 'local'
                    ? { repoId: repo.id, hostId: 'local' }
                    : undefined
                }
                value={model.form?.value ?? null}
                changes={model.changes}
                localOnly={model.localOnly}
                archive={!!charter}
                busy={model.busy}
                disabled={
                  model.busy ||
                  model.loading ||
                  (!model.status && !charter) ||
                  !model.canEdit ||
                  !model.dirty ||
                  !model.form?.value.name.trim()
                }
                onConfirm={(confirmation) => {
                  void model.submit(confirmation).then((ok) => {
                    if (ok) {
                      setEditing(false)
                    }
                  })
                }}
              />
            </>
          ) : (
            <button
              type="button"
              className="wb-btn wb-btn-primary"
              disabled={!model.status?.pr?.url}
              onClick={() => void window.api.shell.openUrl(model.status!.pr!.url!)}
            >
              查看评审
            </button>
          )}
        </footer>
      )}
    </aside>
  )
}

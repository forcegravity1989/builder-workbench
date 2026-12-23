import { useEffect, useState } from 'react'
import { Plus, MessagesSquare, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { ProjectManifest } from '../../../shared/workbench/team-project'
import { DECISION_LABELS } from './version-labels'
import { openProjectMaterialSession } from './project-material-session'
import { prepareEdit, serializeEdit, type Editing, type EditTarget } from './project-material-edit'
export type { EditTarget } from './project-material-edit'

function Fields({
  archived,
  content,
  change
}: {
  archived: string[]
  content: Editing['content']
  change: (next: Editing['content']) => void
}) {
  if (content.kind === 'charter') {
    const keys = [
      ['name', '名称'],
      ['owner', '负责人'],
      ['brief', '简介'],
      ['opportunity', '愿景'],
      ['benchmark', '对标'],
      ['kind', '类型']
    ] as const
    return (
      <div className="grid gap-3">
        {keys.map(([key, title]) => (
          <label key={key} className="grid gap-1 text-sm">
            {title}
            <Input
              value={content.value[key] ?? ''}
              onChange={(e) =>
                change({ ...content, value: { ...content.value, [key]: e.target.value } })
              }
            />
          </label>
        ))}
      </div>
    )
  }
  if (content.kind === 'milestones') {
    const nodes = content.value.milestones
    const update = (milestones: typeof nodes) =>
      change({ ...content, value: { ...content.value, milestones } })
    return (
      <div className="space-y-3">
        {nodes.map((node, index) => (
          <div className="flex items-center gap-2" key={node.id}>
            <Input
              aria-label="里程碑日期"
              type={node.month ? 'month' : 'date'}
              className="w-40"
              value={node.date ?? node.month ?? ''}
              onChange={(e) =>
                update(
                  nodes.map((item, i) =>
                    i === index
                      ? { ...node, [node.month ? 'month' : 'date']: e.target.value }
                      : item
                  )
                )
              }
            />
            <Input
              aria-label="里程碑成果"
              placeholder="到这一天要交付什么？"
              value={node.outcome}
              maxLength={200}
              onChange={(e) =>
                update(
                  nodes.map((item, i) =>
                    i === index ? { ...node, outcome: e.target.value } : item
                  )
                )
              }
            />
            <Button
              aria-label="删除里程碑"
              size="icon"
              variant="ghost"
              onClick={() => update(nodes.filter((item) => item.id !== node.id))}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            update([
              ...nodes,
              { id: crypto.randomUUID(), date: new Date().toISOString().slice(0, 10), outcome: '' }
            ])
          }
        >
          <Plus />
          添加里程碑
        </Button>
      </div>
    )
  }
  if (content.kind === 'plan') {
    const { goals, summary } = content.value
    const update = (next: typeof goals) =>
      change({ ...content, value: { ...content.value, goals: next } })
    const add = () => {
      let i = goals.length + 1
      while (archived.includes(`G${i}`) || goals.some((item) => item.goalId === `G${i}`)) {
        i++
      }
      update([...goals, { goalId: `G${i}`, title: '', metricTargets: [] }])
    }
    return (
      <div className="grid gap-3">
        {goals.map((goal, index) => {
          const set = (patch: Partial<typeof goal>) =>
            update(goals.map((item, i) => (i === index ? { ...goal, ...patch } : item)))
          return (
            <section key={goal.goalId} className="rounded-lg border border-border p-3 space-y-2">
              <div className="flex items-center gap-2">
                <strong className="text-sm text-muted-foreground">{goal.goalId}</strong>
                <Input
                  aria-label={`${goal.goalId} 目标`}
                  placeholder="这个版本想达成什么？"
                  value={goal.title}
                  onChange={(e) => set({ title: e.target.value })}
                />
                {goals.length > 1 && !archived.includes(goal.goalId) && (
                  <Button
                    size="icon"
                    aria-label="移除目标"
                    variant="ghost"
                    onClick={() => update(goals.filter((item) => item.goalId !== goal.goalId))}
                  >
                    <Trash2 />
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                <Input
                  aria-label="交付物"
                  placeholder="交付物"
                  value={goal.deliverable ?? ''}
                  onChange={(e) => set({ deliverable: e.target.value })}
                />
                <Input
                  aria-label="负责人"
                  className="w-36"
                  placeholder="负责人"
                  value={goal.owner ?? ''}
                  onChange={(e) => set({ owner: e.target.value })}
                />
              </div>
              <Textarea
                aria-label="验收标准"
                placeholder="如何验收？"
                className="min-h-14"
                value={goal.acceptance ?? ''}
                onChange={(e) => set({ acceptance: e.target.value })}
              />
            </section>
          )
        })}
        <Button className="justify-self-start" variant="outline" size="sm" onClick={add}>
          <Plus />
          添加目标
        </Button>
        <Input
          aria-label="当前进展"
          placeholder="当前进展"
          value={summary.progress}
          onChange={(e) =>
            change({
              ...content,
              value: { ...content.value, summary: { ...summary, progress: e.target.value } }
            })
          }
        />
        <Input
          aria-label="版本风险"
          placeholder="风险与依赖"
          value={summary.risks}
          onChange={(e) =>
            change({
              ...content,
              value: { ...content.value, summary: { ...summary, risks: e.target.value } }
            })
          }
        />
      </div>
    )
  }
  const rows = content.value.results
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-sm">
        按当前计划逐项核对。工作稿保留说明和下一步，结论在每次归档时由你确认。
      </p>
      {rows.map((row, index) => {
        const goal = content.plan.goals[index]
        const set = (patch: Partial<typeof row>) =>
          change({
            ...content,
            value: {
              ...content.value,
              results: rows.map((item, i) => (i === index ? { ...row, ...patch } : item))
            }
          })
        return (
          <section key={row.goalId} className="space-y-2 rounded-lg border p-3 text-sm">
            <strong>
              {row.goalId}　{goal?.title}
            </strong>
            <p className="whitespace-pre-wrap text-muted-foreground">{goal?.acceptance}</p>
            <div className="flex items-center gap-2">
              {(['met', 'not-met', 'pending'] as const).map((outcome) => (
                <Button
                  key={outcome}
                  size="sm"
                  aria-pressed={row.decision?.outcome === outcome}
                  variant={row.decision?.outcome === outcome ? 'default' : 'outline'}
                  onClick={() =>
                    set({
                      decision: {
                        outcome,
                        source: 'human',
                        recordedAt: '',
                        materialRevision: content.value.planRef.revision,
                        reason: row.note
                      }
                    })
                  }
                >
                  {DECISION_LABELS[outcome]}
                </Button>
              ))}
              {!row.decision && <span className="text-xs text-muted-foreground">尚未判断</span>}
            </div>
            <Textarea
              aria-label="验收说明"
              className="min-h-14"
              placeholder="验收结果与依据"
              value={row.note}
              onChange={(e) => set({ note: e.target.value })}
            />
            <Input
              aria-label="下一步"
              placeholder="下一步"
              value={row.nextStep}
              onChange={(e) => set({ nextStep: e.target.value })}
            />
          </section>
        )
      })}
    </div>
  )
}

export function ProjectVersionEditor({
  anchorId,
  manifest,
  target,
  back,
  done,
  close
}: {
  anchorId: string
  manifest: ProjectManifest
  target: EditTarget
  back: () => void
  done: () => void
  close: () => void
}) {
  const { data, workflow } = target
  const local = data.project.id.startsWith('local:')
  const draftKey = `bw.project.draft.${data.project.associationKey}`
  const choose = workflow === 'plan' && !target.version
  const [name, setName] = useState(() => target.version ?? localStorage.getItem(draftKey) ?? '')
  const [source, setSource] = useState<'team' | 'draft'>()
  const [edit, setEdit] = useState<Editing>()
  const [busy, setBusy] = useState(!choose)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<string>()
  const [pending, setPending] = useState<string>()
  const [start, setStart] = useState(choose ? 0 : 1)
  const [version, setVersion] = useState(target.version)
  useEffect(() => {
    if (!start) {
      return
    }
    let active = true
    void prepareEdit(anchorId, target, version, source)
      .then(
        (value) => {
          if (active) {
            setEdit(value)
          }
        },
        (cause) => {
          if (active) {
            setError(cause instanceof Error ? cause.message : '无法读取工作稿。')
          }
        }
      )
      .finally(() => {
        if (active) {
          setBusy(false)
        }
      })
    return () => {
      active = false
    }
  }, [start, anchorId, target, version, source])
  const chooseSource = (value: 'team' | 'draft') => {
    setBusy(true)
    setEdit(undefined)
    setSource(value)
  }
  const begin = () => {
    if (choose) {
      setVersion(name.trim())
    }
    setBusy(true)
    setError('')
    setStart((n) => n + 1)
  }
  const act = async (action: 'preview' | 'archive' | 'save' | 'session') => {
    if (!edit || busy || edit.differentDraft) {
      return
    }
    setBusy(true)
    setError('')
    try {
      const api = window.api.teamCollaboration
      if (action === 'preview') {
        setPreview(await serializeEdit(edit, data.project.id, true))
        return
      }
      const archive = action === 'archive'
      let head = pending
      if (!head) {
        const raw = archive ? preview : await serializeEdit(edit, data.project.id, false)
        if (!raw) {
          throw new Error('请重新预览后确认。')
        }
        const saved = await api.projectMaterial(
          {
            action: archive ? 'archive' : 'save',
            workflow,
            anchorId,
            version,
            raw,
            expectedHead: edit.snapshot.head,
            expectedRevision: edit.snapshot.draft?.revision ?? null
          },
          local ? undefined : data.project.id,
          data.revision
        )
        if (!saved) {
          throw new Error('未读回刚才保存的资料。')
        }
        if (saved.warning) {
          toast.warning(saved.warning)
        }
        head = saved.head
        if (!archive) {
          if (choose && version) {
            localStorage.setItem(draftKey, version)
          }
          setEdit({ ...edit, snapshot: { ...edit.snapshot, head, draft: saved.draft } })
          if (action === 'session') {
            await openProjectMaterialSession(anchorId, workflow, version, edit.snapshot)
            close()
          } else {
            toast.success('工作稿已保存在本机')
            back()
          }
          return
        }
        if (!local) {
          setPending(head)
        }
      }
      if (!local) {
        await api.project({
          action: 'publish',
          id: data.project.id,
          base: data.revision,
          head,
          path: edit.path,
          anchorId,
          manifest
        })
      }
      if (workflow === 'plan' && localStorage.getItem(draftKey) === version) {
        localStorage.removeItem(draftKey)
      }
      toast.success(local ? '已在本机归档' : '已归档，团队可以查看')
      done()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {!edit && choose && (
        <label className="grid gap-2 text-sm">
          版本号
          <Input
            autoFocus
            placeholder="V1.0.0"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && name.trim() && !busy) {
                begin()
              }
            }}
          />
        </label>
      )}
      {edit && (
        <>
          {choose && <strong>{version}</strong>}
          {edit.differentDraft && (
            <div className="rounded-lg bg-muted p-3 space-y-2 text-sm">
              <p>本机工作稿与下方团队归档内容不同。选择从哪一份继续，保存前不会改动原稿。</p>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => chooseSource('team')}>
                  从团队归档继续
                </Button>
                <Button size="sm" variant="outline" onClick={() => chooseSource('draft')}>
                  继续本机工作稿
                </Button>
              </div>
            </div>
          )}
          <fieldset disabled={busy || !!preview || edit.differentDraft} className="min-w-0">
            <Fields
              archived={
                data.plans
                  .find((row) => row.version === version)
                  ?.goals.map((goal) => goal.goalId) ?? []
              }
              content={edit.content}
              change={(content) => setEdit({ ...edit, content })}
            />
          </fieldset>
          {preview && (
            <div className="rounded-lg bg-muted p-3 text-sm space-y-2">
              <p>
                {local
                  ? '确认后写入本机归档。'
                  : '确认后，拿到项目地址的 W3 用户都能查看这份资料。'}
                {workflow === 'acceptance' ? '包含各仓的任务快照和你确认的结论。' : ''}
              </p>
              <details>
                <summary className="cursor-pointer">核对完整内容</summary>
                <pre className="whitespace-pre-wrap break-all text-xs">{preview}</pre>
              </details>
            </div>
          )}
        </>
      )}
      {busy && (
        <p className="text-muted-foreground text-sm" role="status">
          正在处理项目资料…
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm break-all">
          {pending ? '本机已归档，团队还未更新。' : ''}
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <Button
          className="mr-auto"
          variant="ghost"
          disabled={busy}
          onClick={() => (preview && !pending ? setPreview(undefined) : back())}
        >
          {preview && !pending ? '继续编辑' : '返回'}
        </Button>
        {edit?.differentDraft ? null : !edit ? (
          <Button disabled={busy || (choose && !name.trim())} onClick={begin}>
            {error ? '重新读取' : '继续'}
          </Button>
        ) : preview ? (
          <Button disabled={busy} onClick={() => void act('archive')}>
            {pending ? '重试发布' : local ? '确认归档' : '确认归档并共享'}
          </Button>
        ) : (
          <>
            <Button variant="outline" disabled={busy} onClick={() => void act('session')}>
              <MessagesSquare />
              在会话中继续
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void act('save')}>
              保存工作稿
            </Button>
            <Button disabled={busy} onClick={() => void act('preview')}>
              预览归档
            </Button>
          </>
        )}
      </div>
    </>
  )
}

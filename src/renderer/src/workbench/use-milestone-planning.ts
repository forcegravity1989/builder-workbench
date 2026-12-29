import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { toast } from 'sonner'
import { prepareManagedMilestoneSession } from './managed-milestone-actions'
import { notifyWorkbenchError } from './error-feedback'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { CHARTER_BRANCH } from '../../../shared/workbench/project-charter'
import {
  milestoneProblems,
  type MilestoneDraft
} from '../../../shared/workbench/project-milestones'
import { ensureNamedWorktree, nativeWorkspaceScopeKey } from './version-cycle/native-workspace'
import { updateTrunkCode } from './version-cycle/trunk-update-port'
import {
  discardMilestoneWorking,
  readFormalMilestones,
  readMilestones,
  readMilestoneWorking,
  submitMilestones,
  type MilestoneScope
} from './milestone-port'
import {
  sessions,
  operations,
  beginMilestoneEditing,
  changed,
  flush,
  fromMaterial,
  milestoneFile,
  notify,
  put,
  sameDraft,
  saveView,
  subscribe,
  unsaved,
  type Session
} from './milestone-planning-session'
import { readLegacyMilestoneDraft } from './milestone-recovery'
import type { ManagedMilestones } from './managed-milestones'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const savedScope = (scope: MilestoneScope, s: Session | undefined): MilestoneScope | null =>
  s?.data.project ? { ...scope, worktreeId: s.data.project.worktreeId } : null

export function useMilestonePlanning(
  scope: MilestoneScope | null,
  refreshToken: number,
  managed?: ManagedMilestones | null
) {
  const key =
    managed?.key ??
    (scope ? `${nativeWorkspaceScopeKey(scope)}:${scope.worktreeId}` : 'unavailable')
  const current = useRef({ scope, key })
  current.current = { scope, key }
  const state = useSyncExternalStore(
    subscribe,
    useCallback(() => sessions.get(key) ?? null, [key]),
    () => null
  )
  const operation = useSyncExternalStore(
    subscribe,
    useCallback(() => operations.get(key), [key]),
    () => undefined
  )
  const [reading, setReading] = useState(false)
  const [preview, setPreview] = useState<{ key: string; state: Session } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [updateError, setUpdateError] = useState<string | null>(null)
  const generation = useRef(0)

  const reload = useCallback(
    async (useFile = false, background = false) => {
      const target = current.current.scope
      if (
        (!target && !managed) ||
        current.current.key !== key ||
        (background && operations.has(key))
      ) {
        return
      }
      const ticket = ++generation.current
      const active = () => ticket === generation.current && current.current.key === key
      if (managed || !background || !sessions.has(key)) {
        setReading(true)
      }
      setError(null)
      try {
        if (managed && sessions.get(key)?.saving) {
          await flush(key, managed)
          if (!active() || operations.has(key)) {
            return
          }
        }
        const started = background ? sessions.get(key) : undefined
        if (managed && !started?.data.project) {
          const { read, draft } = await managed.preview()
          if (active() && !operations.has(key) && !sessions.get(key)?.data.project) {
            const initial = fromMaterial(key, read, started)
            put(key, draft ? { ...initial, draft, saved: draft } : initial)
          }
          return
        }
        const full = managed ? managed.prepare() : target && readMilestones(target)
        if (target && !managed && !sessions.has(key)) {
          void readFormalMilestones(target)
            .then(({ formal }) => {
              if (active() && !sessions.has(key)) {
                setPreview({
                  key,
                  state: fromMaterial(key, {
                    formal,
                    project: null,
                    review: { pr: null, remoteAvailable: null }
                  })
                })
              }
            })
            .catch(() => {
              // The full read still reports source errors and any partial results.
            })
        }
        const data = await full
        if (!data || !active()) {
          return
        }
        const previous = sessions.get(key)
        if (previous?.saving || (useFile && !data.project?.working)) {
          return
        }
        if (
          started &&
          (operations.has(key) ||
            previous?.draft !== started.draft ||
            previous?.saved !== started.saved ||
            previous?.revision !== started.revision)
        ) {
          return
        }
        put(key, fromMaterial(key, data, previous, useFile, !!managed))
        setPreview(null)
        if (!previous && !managed) {
          void readLegacyMilestoneDraft(key)
            .then((legacy) => {
              const latest = sessions.get(key)
              if (legacy && latest && !sameDraft(legacy.draft, latest.draft)) {
                put(key, { ...latest, legacy })
              }
            })
            .catch(() => toast.error('旧版里程碑草稿无法读取，原文件仍保留。'))
        }
      } catch (reason) {
        if (active()) {
          setError(message(reason))
        }
      } finally {
        if (active()) {
          setReading(false)
        }
      }
    },
    [key, managed]
  )

  useEffect(() => {
    setUpdateError(null)
    void reload(false, true)
  }, [reload, refreshToken])
  useEffect(
    () => () => {
      // 换项目或离开时作废进行中的读取。刷新令牌只触发再读，不提前作废。
      generation.current++
    },
    [key]
  )

  const projectId = state?.data.project?.worktreeId
  useEffect(() => {
    if (!projectId || managed) {
      return
    }
    let disposed = false
    let checking = false
    const check = async () => {
      const target = current.current.scope
      const before = sessions.get(key)
      if (!target || disposed || checking || !before || before.saving || operations.has(key)) {
        return
      }
      checking = true
      try {
        const file = await readMilestoneWorking({ ...target, worktreeId: projectId })
        if (
          !disposed &&
          sessions.get(key) === before &&
          !operations.has(key) &&
          (!before.data.project?.working ||
            (!before.fileChanged && file.revision !== before.revision))
        ) {
          await reload(false, true)
        }
      } catch {
        if (!disposed && sessions.get(key) === before && !before.data.project?.workingError) {
          await reload(false, true)
        }
      } finally {
        checking = false
      }
    }
    const stopPolling = installWindowVisibilityInterval({
      run: () => void check(),
      intervalMs: 5000
    })
    const focus = () => {
      if (!operations.has(key) && !sessions.get(key)?.saving) {
        void reload(false, true)
      }
    }
    window.addEventListener('focus', focus)
    return () => {
      disposed = true
      stopPolling()
      window.removeEventListener('focus', focus)
    }
  }, [key, projectId, reload, managed])

  useEffect(() => {
    const target = current.current.scope
    return () => {
      saveView(key)
      const s = sessions.get(key)
      const project = managed ? managed.prepared() && managed : target && savedScope(target, s)
      if (project && s && unsaved(s) && !operations.has(key)) {
        void flush(key, project)
      }
    }
  }, [key, managed])
  useEffect(() => {
    const timer = setTimeout(() => saveView(key), 350)
    return () => clearTimeout(timer)
  }, [key, state?.viewDate, state?.rangeOnly, state?.scrollX, state?.scrollY, state?.pageY])
  useEffect(() => {
    const target = current.current.scope
    const s = sessions.get(key)
    const project = managed ?? (target && savedScope(target, s))
    if (
      !project ||
      !s ||
      !unsaved(s) ||
      s.fileChanged ||
      operation ||
      (managed && (reading || !managed.prepared()))
    ) {
      return
    }
    const timer = setTimeout(() => void flush(key, project), 600)
    return () => clearTimeout(timer)
  }, [key, state?.draft, state?.fileChanged, projectId, operation, managed, reading])

  const patch = (update: Partial<Session>) => {
    const s = sessions.get(key)
    if (s) {
      put(key, { ...s, ...update })
    }
  }

  const change = (update: (draft: MilestoneDraft) => MilestoneDraft, fieldEdit = false) => {
    const s = sessions.get(key)
    if (!s?.data.project?.working || operations.has(key) || reading) {
      return
    }
    const draft = update(s.draft)
    if (sameDraft(draft, s.draft)) {
      return
    }
    const field = fieldEdit
      ? document.activeElement?.matches('.wb-ml-inline')
        ? document.activeElement
        : s.field
      : null
    const past = field && field === s.field ? [...s.past] : [...s.past.slice(-99), s.draft]
    if (past.at(-1) && sameDraft(past.at(-1)!, draft)) {
      past.pop()
    }
    put(key, { ...s, draft, past, future: [], field, submitError: undefined })
  }

  const history = (direction: 'undo' | 'redo') => {
    const s = sessions.get(key)
    const draft = (direction === 'undo' ? s?.past : s?.future)?.at(-1)
    if (!s || !draft || operations.has(key) || reading) {
      return
    }
    put(key, {
      ...s,
      draft,
      field: null,
      submitError: undefined,
      past: direction === 'undo' ? s.past.slice(0, -1) : [...s.past, s.draft],
      future: direction === 'undo' ? [...s.future, s.draft] : s.future.slice(0, -1)
    })
  }

  const act = async (
    kind: 'prepare' | 'submit' | 'update',
    run: (project: MilestoneScope | ManagedMilestones) => Promise<void> | void,
    prepare?: 'edit' | 'reload'
  ) => {
    const existing = sessions.get(key)
    if (!existing || (managed ? !managed.writable : !scope)) {
      return
    }
    if (reading || operations.has(key)) {
      toast('正在读取或处理项目材料，请稍后再试。', { id: 'milestone-busy' })
      return
    }
    operations.set(key, kind)
    notify()
    try {
      if (managed) {
        if (prepare || !managed.prepared() || !existing.data.project) {
          if (!(await prepareManagedMilestoneSession(managed, prepare ?? 'submit'))) {
            return
          }
        }
        await run(managed)
        return
      }
      if (!scope) {
        return
      }
      let project = savedScope(scope, existing)
      if (!project) {
        const tree = await ensureNamedWorktree(scope, CHARTER_BRANCH, 'project')
        project = { ...scope, worktreeId: tree.id }
        await reload()
      }
      await run(project)
    } catch (reason) {
      if (kind === 'submit') {
        patch({ submitError: message(reason) })
        if (managed) {
          notifyWorkbenchError('里程碑提交失败', reason, message(reason))
        } else {
          toast.error('里程碑提交失败')
        }
      } else if (managed) {
        toast.error('里程碑操作未完成', { description: message(reason) })
      } else if (current.current.key === key) {
        setUpdateError(message(reason))
      }
    } finally {
      operations.delete(key)
      notify()
    }
  }

  const submit = (reviewConfirmation?: string) =>
    act('submit', async (project) => {
      const s = sessions.get(key)
      if (!s) {
        return
      }
      const problems = milestoneProblems(s.draft, s.baseline)
      const rejected = s.fileChanged
        ? '里程碑文件已被改动，请先复制修改或载入文件后再提交。'
        : s.data.review.queryFailed
          ? '评审状态未读到，请先重试读取后再提交。'
          : !managed && !changed(s) && !s.retry && !s.data.project?.pendingReview
            ? '没有可提交的改动。'
            : problems[0]
      if (rejected) {
        toast.error(rejected)
        return
      }
      patch({ submitError: undefined })
      if (!(await flush(key, project))) {
        toast.error('里程碑未能保存，未提交。')
        return
      }
      const saved = sessions.get(key)
      if (!saved || unsaved(saved)) {
        return
      }
      if ('share' in project) {
        return project.share(milestoneFile(saved.draft), saved.revision)
      }
      const { revision } = saved
      if (!revision) {
        toast.error('里程碑文件版本未读到，未提交。请重试读取后再提交。')
        return
      }
      const { outcome } = await submitMilestones(project, revision, reviewConfirmation)
      await reload()
      if (outcome.mode === 'failed') {
        patch({ retry: true, submitError: outcome.error })
        toast.error('里程碑提交失败')
      } else {
        patch({ retry: false, past: [], future: [], field: null })
        if (outcome.mode === 'pr') {
          const url = outcome.pr.url
          toast.success('里程碑已提交评审', {
            action: url
              ? { label: '查看评审', onClick: () => void window.api.shell.openUrl(url) }
              : undefined
          })
        }
      }
    })

  const update = () =>
    act('update', async (project) => {
      if ('share' in project) {
        return
      }
      setUpdateError(null)
      const s = sessions.get(key)
      if (s && unsaved(s) && !(await flush(key, project))) {
        return
      }
      const result = await updateTrunkCode(
        { repoId: project.repoId, worktreeId: project.worktreeId, hostId: project.hostId },
        project.runtimeOwnerEnvironmentId,
        CHARTER_BRANCH
      )
      await reload()
      if (current.current.key === key) {
        if (result.updated) {
          toast.success(result.pulled ? '项目材料工作树已更新' : '项目材料工作树已是最新')
        } else {
          setUpdateError(result.reason ?? '未能确认工作树是否已更新。')
        }
      }
    })

  const restoreLegacy = () =>
    act('prepare', async (project) => {
      const s = sessions.get(key)
      if (!s?.legacy || !sameDraft(s.draft, s.legacy.baseline) || unsaved(s)) {
        return
      }
      put(key, { ...s, draft: s.legacy.draft })
      if (await flush(key, project)) {
        try {
          localStorage.setItem(`bw:milestone-restored:${key}`, s.legacy.revision)
        } catch {
          // A future read also compares the draft with the current file.
        }
        patch({ legacy: undefined })
        beginMilestoneEditing(key)
      }
    })

  return {
    state: state ?? (preview?.key === key ? preview.state : null),
    confirmed: state !== null,
    reading,
    writing: operation === 'submit',
    updating: operation === 'update',
    busy: reading || !!operation || state === null,
    error,
    updateError,
    dirty: state ? changed(state) : false,
    unsaved: state ? unsaved(state) : false,
    patch,
    edit: (update: (draft: MilestoneDraft) => MilestoneDraft) => change(update),
    editField: (update: (draft: MilestoneDraft) => MilestoneDraft) => change(update, true),
    reload:
      managed && state ? () => act('prepare', () => beginMilestoneEditing(key), 'reload') : reload,
    update,
    submit,
    save: () => {
      const project = managed ?? (scope && savedScope(scope, sessions.get(key)))
      return project && flush(key, project)
    },
    revert: () =>
      act('prepare', async (project) => {
        const s = sessions.get(key)
        if (!s || s.fileChanged || (s.saving && !(await flush(key, project)))) {
          return
        }
        try {
          const revision = sessions.get(key)?.revision ?? null
          if ('share' in project) {
            const restored = await project.write('save', milestoneFile(s.baseline), revision)
            patch({
              draft: s.baseline,
              saved: s.baseline,
              revision: restored.revision,
              past: [],
              future: [],
              saveError: undefined
            })
          } else {
            await discardMilestoneWorking(project, revision)
            await reload(true)
          }
          patch({ submitError: undefined, retry: false })
        } catch (reason) {
          if (!managed) {
            await reload()
          }
          toast.error('未能恢复最近提交', { description: message(reason) })
        }
      }),
    restoreLegacy,
    finishEditing: () =>
      patch({ editing: false, field: null, featureOrder: undefined, pinnedFeatures: [] }),
    undo: () => history('undo'),
    redo: () => history('redo'),
    beginEditing: () => act('prepare', () => beginMilestoneEditing(key), 'edit'),
    beginFieldEdit: () => patch({ field: null }),
    canUndo: Boolean(state?.past.length),
    canRedo: Boolean(state?.future.length)
  }
}

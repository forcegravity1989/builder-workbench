import { notifyMaterialFailure } from './managed-material-feedback'
import { toast } from 'sonner'
import type { ManagedProject } from './ManagedProjectContext'
import { openManagedProject } from './project-destination'
import {
  type ScheduledVersion,
  compareMilestoneWindows,
  milestoneProblems,
  type MilestoneDraft
} from '../../../shared/workbench/project-milestones'
import {
  sessions,
  sameDraft,
  operations,
  flush,
  notify,
  put,
  fromMaterial,
  beginMilestoneEditing,
  unsaved
} from './milestone-planning-session'
import type { ManagedMilestones } from './managed-milestones'

function serialized(draft: MilestoneDraft) {
  return { ...draft.material, versionPlans: draft.versions.toSorted(compareMilestoneWindows) }
}

export function openManagedMilestoneVersion(project: ManagedProject, version: ScheduledVersion) {
  if (
    project.data.plans.some(
      (item) => item.version === version.version && item.cycleId === version.cycleId
    )
  ) {
    openManagedProject(project.id, 'version', version.version)
    return
  }
  toast(
    project.owner ? '该版本只有里程碑排期。请在侧栏用同一版本名新建计划。' : '该版本尚无正式计划。'
  )
}

// Finish the pending debounced write against its original HEAD before syncing.
export async function flushManagedMilestones(source: ManagedMilestones | null) {
  if (!source) {
    return
  }
  const { key } = source
  if (operations.has(key)) {
    throw new Error('里程碑操作进行中，请稍后再更新。')
  }
  const session = sessions.get(key)
  if (session && (session.saving || unsaved(session)) && !(await flush(key, source))) {
    throw new Error('里程碑尚未保存，请先核对当前输入再更新资料。')
  }
}

export function managedMilestoneActions(source: ManagedMilestones) {
  const { key } = source
  const run = async (action: 'prepare' | 'share' | 'revert' | 'reload') => {
    const existing = sessions.get(key)
    if (!existing || operations.has(key) || !source.writable) {
      return
    }
    operations.set(key, action === 'share' ? 'submit' : 'prepare')
    notify()
    try {
      if (action === 'prepare' || action === 'reload') {
        if (existing.saving && !(await flush(key, source))) {
          return
        }
        const read = await source.prepare()
        const latest = sessions.get(key)
        if (!read || !latest) {
          return
        }
        const previous =
          action === 'reload' ? { ...latest, draft: latest.saved, past: [], future: [] } : latest
        put(key, fromMaterial(key, read, previous))
        beginMilestoneEditing(key)
        return
      }
      if (action === 'revert') {
        if (existing.saving && !(await flush(key, source))) {
          return
        }
        const current = sessions.get(key)
        if (!current || current.fileChanged) {
          return
        }
        const { revision } = await source.write(
          'save',
          serialized(current.baseline),
          current.revision
        )
        if (sessions.get(key) === current) {
          put(key, {
            ...current,
            draft: current.baseline,
            saved: current.baseline,
            revision,
            past: [],
            future: [],
            submitError: undefined,
            saveError: undefined
          })
        }
        return
      }
      const [problem] = milestoneProblems(existing.draft, existing.baseline)
      if (problem) {
        throw new Error(problem)
      }
      if (!existing.data.project) {
        const read = await source.prepare()
        if (!read || !sessions.has(key)) {
          return
        }
        const prepared = fromMaterial(key, read, existing)
        put(key, prepared)
        if (!sameDraft(existing.draft, prepared.draft)) {
          throw new Error('本机里程碑已更新，请核对后再提交。')
        }
      }
      if (!(await flush(key, source))) {
        throw new Error('请先核对尚未保存的里程碑工作稿。')
      }
      const saved = sessions.get(key)
      if (!saved || unsaved(saved)) {
        return
      }
      await source.share(serialized(saved.draft), saved.revision)
      const latest = sessions.get(key)
      if (latest) {
        put(key, { ...latest, submitError: undefined })
      }
    } catch (cause) {
      const description = cause instanceof Error ? cause.message : String(cause)
      const current = sessions.get(key)
      if (source.anchorId && action === 'share') {
        const hint =
          current && unsaved(current)
            ? '修改尚未保存，请先核对当前输入。'
            : '请核对本机里程碑后重试。'
        notifyMaterialFailure(source.anchorId, '里程碑提交失败', cause, hint)
      } else {
        toast.error('里程碑操作未完成', { description })
      }
      if (current && action === 'share') {
        put(key, { ...current, submitError: description })
      }
    } finally {
      operations.delete(key)
      notify()
    }
  }
  return {
    beginEditing: () => run('prepare'),
    reload: () => run('reload'),
    revert: () => run('revert'),
    submit: () => run('share'),
    save: () => flush(key, source)
  }
}

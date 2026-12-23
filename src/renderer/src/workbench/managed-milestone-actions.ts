import { toast } from 'sonner'
import type { ManagedProject } from './ManagedProjectContext'
import type { ScheduledVersion } from '../../../shared/workbench/project-milestones'
import { openManagedProject } from './project-destination'
import {
  compareMilestoneWindows,
  milestoneProblems,
  type MilestoneDraft
} from '../../../shared/workbench/project-milestones'
import {
  sessions,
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

export function managedMilestoneActions(source: ManagedMilestones, refresh: () => void) {
  const { key } = source
  const run = async (action: 'prepare' | 'archive' | 'session' | 'revert' | 'reload') => {
    const existing = sessions.get(key)
    if (!existing || operations.has(key) || !source.writable) {
      return
    }
    operations.set(key, action === 'archive' ? 'submit' : 'prepare')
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
      if (action === 'archive') {
        const [problem] = milestoneProblems(existing.draft, existing.baseline)
        if (problem) {
          throw new Error(problem)
        }
      }
      if (!(await flush(key, source))) {
        throw new Error('请先核对尚未保存的里程碑工作稿。')
      }
      const saved = sessions.get(key)
      if (!saved || unsaved(saved)) {
        return
      }
      const { revision } = await source.write(action, serialized(saved.draft), saved.revision)
      if (!sessions.has(key)) {
        return
      }
      if (action === 'archive') {
        toast.success(source.local ? '里程碑已在本机归档' : '里程碑已归档，团队可以查看')
        refresh()
      } else {
        put(key, { ...saved, revision })
      }
    } catch (cause) {
      const description = cause instanceof Error ? cause.message : String(cause)
      toast.error('里程碑操作未完成', { description })
      const current = sessions.get(key)
      if (current && action === 'archive') {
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
    session: () => run('session'),
    submit: () => run('archive'),
    save: () => flush(key, source)
  }
}

import { toast } from 'sonner'
import type { ManagedProject } from './ManagedProjectContext'
import { openManagedProject } from './project-destination'
import type { ScheduledVersion } from '../../../shared/workbench/project-milestones'
import {
  sessions,
  operations,
  flush,
  unsaved,
  put,
  fromMaterial,
  sameDraft
} from './milestone-planning-session'
import type { ManagedMilestones } from './managed-milestones'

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

export async function prepareManagedMilestoneSession(
  source: ManagedMilestones,
  intent: 'edit' | 'reload' | 'submit'
) {
  const { key } = source
  const existing = sessions.get(key)
  if (!existing || (existing.saving && !(await flush(key, source)))) {
    return false
  }
  const data = await source.prepare()
  const previous = sessions.get(key)
  if (!data || !previous) {
    return false
  }
  const next = fromMaterial(key, data, previous, intent === 'reload', true)
  put(key, next)
  if (intent === 'submit' && !sameDraft(existing.draft, next.draft)) {
    throw new Error('本机里程碑已更新，请核对后再提交。')
  }
  return true
}

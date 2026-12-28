import type { MilestoneDraft } from '../../shared/workbench/project-milestones'
import type { readMilestoneSnapshot } from './milestone-snapshot'

type Snapshot = Awaited<ReturnType<typeof readMilestoneSnapshot>>

export function validateMilestoneSubmission(
  committed: Snapshot,
  formal: Snapshot,
  draft: MilestoneDraft,
  started: Set<string>,
  localPlans: { version: string; cycleId: string }[]
) {
  const registered = [
    ...committed.registeredVersions,
    ...formal.registeredVersions,
    ...localPlans.map((plan) => ({ ...plan, started: true }))
  ]
  // Only an unregistered draft ID can be replaced. Known IDs must go through rename checks.
  const replacements = new Map<string, string>()
  const versions = draft.versions.map((next) => {
    if (registered.some((old) => old.cycleId === next.cycleId)) {
      return next
    }
    const match = registered.find((old) => old.version === next.version)
    if (!match) {
      return next
    }
    if (registered.some((old) => old.cycleId === match.cycleId && old.version !== next.version)) {
      throw new Error(`${next.version} 的版本身份不一致，请核对材料。`)
    }
    replacements.set(next.cycleId, match.cycleId)
    return { ...next, cycleId: match.cycleId }
  })
  if (new Set(versions.map((v) => v.cycleId)).size !== versions.length) {
    throw new Error('版本身份重复，请核对版本排期。')
  }
  for (const old of committed.snapshot.versions) {
    if (!versions.some((v) => v.cycleId === old.cycleId)) {
      throw new Error('此入口不能删除已有项目版本。')
    }
  }
  for (const next of versions) {
    const prior = registered.filter((v) => v.cycleId === next.cycleId)
    if (!prior.length && started.has(next.version)) {
      throw new Error(`${next.version} 已开始计划，请核对并合入该版本材料。`)
    }
    for (const old of prior) {
      if (old.version === next.version) {
        continue
      }
      if (old.version.toLowerCase() === next.version.toLowerCase()) {
        throw new Error('版本改名不能仅改变大小写，请保留实际版本名称。')
      }
      if (old.started || started.has(old.version) || started.has(next.version)) {
        throw new Error(`${old.version} 已开始计划，请在里程碑中保留其版本身份。`)
      }
    }
    if (
      registered.some(
        (v) => v.version.toLowerCase() === next.version.toLowerCase() && v.cycleId !== next.cycleId
      )
    ) {
      throw new Error(`版本 ${next.version} 已存在。`)
    }
  }
  return replacements
}

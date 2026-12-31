import { readVersionHistoryLog, versionHistoryLogArgs } from './version-history-log'
import { isDeepStrictEqual } from 'node:util'
import type { VersionHistoryPlan } from '../../shared/workbench/version-history'
import { PlanningMaterialSchema, SourceCommit } from '../../shared/workbench/version-material'
import {
  decodeHistorySnapshot,
  HistorySourceError,
  planningMaterialGitPath
} from './version-history-snapshot'

type Reference = Extract<VersionHistoryPlan['planRef'], { kind: 'committed' }>

/** A revision is proof only when the bytes came from Git, never from a checkout. */
export async function committedPlan(
  ref: Reference,
  git: (args: string[]) => Promise<Buffer>,
  tips: () => Promise<string[]>
) {
  const path = planningMaterialGitPath(ref.version, 'plan')
  async function read(commit: string) {
    const raw = await git(['show', `${SourceCommit.parse(commit)}:${path}`])
    const snapshot = decodeHistorySnapshot(raw, ref.version, 'plan')
    return {
      ...snapshot,
      document: PlanningMaterialSchema.parse(snapshot.document),
      planRef: { ...ref, sourceCommit: commit, revision: snapshot.revision }
    }
  }
  const original = await read(ref.sourceCommit).catch(() => null)
  if (original?.document.cycleId === ref.cycleId && original.revision === ref.revision) {
    return original
  }
  if (original && original.document.cycleId !== ref.cycleId) {
    throw new HistorySourceError('history-identity-mismatch', '计划周期不同')
  }
  // Older writers sometimes paired the previous commit with the revision after
  // minutes changed. Find those exact bytes and compare the complete goal objects.
  async function* revisions() {
    const heads = new Set(await tips())
    yield* heads
    for (const head of heads) {
      const log = await git(versionHistoryLogArgs(head)).catch(() => null)
      if (!log) {
        continue
      }
      let count = 0
      for (const record of readVersionHistoryLog(log)) {
        if (record.file !== path || heads.has(record.sourceCommit)) {
          continue
        }
        yield record.sourceCommit
        if (++count === 16) {
          break
        }
      }
    }
  }
  for await (const commit of revisions()) {
    const candidate = await read(commit).catch(() => null)
    if (
      !candidate ||
      candidate.document.cycleId !== ref.cycleId ||
      candidate.revision !== ref.revision
    ) {
      continue
    }
    if (original && !isDeepStrictEqual(original.document.goals, candidate.document.goals)) {
      break
    }
    return candidate
  }
  throw new HistorySourceError(
    original ? 'history-identity-mismatch' : 'history-unavailable',
    original ? '计划目标或验收标准尚未核实，原记录已保留。' : '暂时无法读取已提交的计划。'
  )
}

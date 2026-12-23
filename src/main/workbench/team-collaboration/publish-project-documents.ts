import { createHash } from 'node:crypto'
import {
  PlanningMaterialSchema,
  AcceptanceMaterialSchema
} from '../../../shared/workbench/version-material'
import {
  MILESTONES_PATH,
  MilestoneMaterialSchema
} from '../../../shared/workbench/project-milestones'
import type { PublishedProject } from '../../../shared/workbench/team-project'
import type { ProjectMaterialSnapshot } from '../../../shared/workbench/project-material'

type Ref = { version: string; cycleId: string; sourceCommit: string; revision: string }
type Source = { files: Record<string, string>; head: string }
const fingerprint = (raw: string) => `sha256:${createHash('sha256').update(raw).digest('hex')}`
const mismatch = () => new Error('资料与引用的归档不一致，请核对原计划和验收记录。')
const jsonPath = /^\.bw\/planning\/([^/]+)\/(data|acceptance)\.json$/

// A user's private commit IDs are meaningless on the service. Traverse only explicit
// archived dependencies, publish them before their consumers, and preserve the original bytes.
export async function publishProjectDocuments(
  snapshot: ProjectMaterialSnapshot,
  project: PublishedProject,
  path: string | undefined,
  readLocal: (commit: string) => Promise<Source>,
  readRemote: (commit: string) => Promise<PublishedProject>,
  commit: (base: PublishedProject, files: Record<string, string>) => Promise<PublishedProject>
) {
  const pending = new Set<string>()
  const published = new Map<string, Ref>()
  const written = new Map<string, string>()
  let current = project
  async function push(file: string, raw: string) {
    if (current.files?.[file] !== raw) {
      current = await commit(current, { [file]: raw })
      if (current.revision) {
        written.set(file, current.revision)
      }
    }
    const revision =
      current.fileRevisions?.[file]?.revision ?? written.get(file) ?? current.revision
    if (!revision || current.files?.[file] !== raw) {
      throw mismatch()
    }
    return revision
  }
  async function pin(ref: Ref, kind: 'data' | 'acceptance'): Promise<Ref> {
    const file = `.bw/planning/${ref.version}/${kind}.json`
    const key = JSON.stringify([file, ref.sourceCommit, ref.revision, ref.cycleId])
    const previous = published.get(key)
    if (previous) {
      return previous
    }
    if (pending.has(key) || pending.size >= 100) {
      throw mismatch()
    }
    pending.add(key)
    try {
      // Imported plans may already reference a service revision. Do not replace a
      // newer plan with its predecessor when publishing an individual document.
      const local = await readLocal(ref.sourceCommit).catch(() => null)
      if (!local) {
        const pinned = await readRemote(ref.sourceCommit)
        const data = pinned.files?.[file]
        if (
          pinned.revision !== ref.sourceCommit ||
          !data ||
          fingerprint(data) !== ref.revision ||
          JSON.parse(data).cycleId !== ref.cycleId
        ) {
          throw mismatch()
        }
        return ref
      }
      const data = local.files[file]
      if (
        local.head !== ref.sourceCommit ||
        !data ||
        fingerprint(data) !== ref.revision ||
        JSON.parse(data).cycleId !== ref.cycleId ||
        (path && current.files?.[file] !== data)
      ) {
        throw mismatch()
      }
      const canonical = path ? data : await rewriteReferences(file, data)
      const sourceCommit = await push(file, canonical)
      const result = { ...ref, sourceCommit, revision: fingerprint(canonical) }
      published.set(key, result)
      return result
    } finally {
      pending.delete(key)
    }
  }
  async function rewriteReferences(file: string, raw: string): Promise<string> {
    if (file === '.bw/project.toml') {
      return raw
    }
    if (file === MILESTONES_PATH) {
      MilestoneMaterialSchema.parse(JSON.parse(raw))
      return raw
    }
    const match = jsonPath.exec(file)
    if (!match) {
      throw mismatch()
    }
    const parsed = JSON.parse(raw)
    if (match[1] !== parsed.version) {
      throw mismatch()
    }
    if (match[2] === 'data') {
      const plan = PlanningMaterialSchema.parse(parsed)
      const ref = plan.summary.progressSource
      if (!ref) {
        return raw
      }
      const next = await pin(ref, 'acceptance')
      if (ref.sourceCommit === next.sourceCommit) {
        return raw
      }
      parsed.summary.progressSource = next
    } else {
      const { planRef } = AcceptanceMaterialSchema.parse(parsed)
      if (planRef.kind !== 'committed') {
        throw mismatch()
      }
      const next = await pin(planRef, 'data')
      if (planRef.sourceCommit === next.sourceCommit) {
        return raw
      }
      parsed.planRef = { ...next, kind: 'committed' }
    }
    return `${JSON.stringify(parsed, null, 2)}\n`
  }
  const files = path
    ? [path]
    : Object.keys(snapshot.files).filter(
        (file) => file === '.bw/project.toml' || file === MILESTONES_PATH || jsonPath.test(file)
      )
  // During activation only the private chain may contain intermediate snapshots.
  // Restore every current document before promoting the chain.
  const latest: Record<string, string> = {}
  for (const file of files) {
    const raw = snapshot.files[file]
    if (!raw) {
      throw mismatch()
    }
    latest[file] = await rewriteReferences(file, raw)
  }
  // Dependencies above need individual commit IDs. Batch the remaining documents
  // within the service's 32-file / 2 MiB JSON limits, including envelope overhead.
  let batch: Record<string, string> = {}
  let bytes = 0
  for (const [file, raw] of Object.entries(latest)) {
    if (current.files?.[file] === raw) {
      continue
    }
    const size = Buffer.byteLength(JSON.stringify({ [file]: raw }))
    if (bytes && (Object.keys(batch).length === 32 || bytes + size > 2 * 1024 * 1024 - 512)) {
      current = await commit(current, batch)
      batch = {}
      bytes = 0
    }
    batch[file] = raw
    bytes += size
  }
  return bytes ? commit(current, batch) : current
}

import { isDeepStrictEqual } from 'node:util'
import type { TeamDirectory, TeamDirectoryProject } from '../../../shared/team-directory'
import { sharedProjectId } from '../../../shared/workbench/team-project'

const hostFields = ['host_id', 'orca_endpoint'] as const
const profileFields = ['name', 'avatar', 'member_type'] as const
type JsonRecord = Record<string, unknown>
type ProjectRow = { raw: JsonRecord; project: TeamDirectoryProject }

export const TEAM_DIRECTORY_WRITE_CONFLICT =
  '团队目录刚被其他成员更新，你的修改没有保存。请关闭并重新打开团队设置，核对最新内容后再操作。'

function conflict(): never {
  throw new Error(TEAM_DIRECTORY_WRITE_CONFLICT)
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function record(value: unknown): JsonRecord {
  return isRecord(value) ? value : conflict()
}

function id(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    return conflict()
  }
  return value
}

function optionalText(value: unknown): string | undefined {
  return value === undefined
    ? undefined
    : typeof value === 'string'
      ? value || undefined
      : conflict()
}

function readHosts(hosts: unknown): Map<string, JsonRecord> {
  if (!Array.isArray(hosts)) {
    return conflict()
  }
  const byId = new Map<string, JsonRecord>()
  for (const value of hosts) {
    const host = record(value)
    const memberId = id(host.member_id)
    if (
      byId.has(memberId) ||
      (host.identity_source !== undefined && host.identity_source !== 'welink-cli')
    ) {
      return conflict()
    }
    for (const field of [...profileFields, ...hostFields]) {
      optionalText(host[field])
    }
    byId.set(memberId, host)
  }
  return byId
}

function readProjects(projects: unknown): Map<string, ProjectRow[]> {
  if (!Array.isArray(projects)) {
    return conflict()
  }
  const byTarget = new Map<string, ProjectRow[]>()
  for (const value of projects) {
    const raw = record(value)
    const repoId = id(raw.repo_id)
    const source = raw.source === undefined ? undefined : record(raw.source)
    const project = {
      repo_id: repoId,
      name: optionalText(raw.name),
      repository: optionalText(raw.repository),
      source: source && {
        member_id: id(source.member_id),
        local_repo_id: id(source.local_repo_id)
      }
    }
    // Registering a local checkout can replace its old Git remote. Shared projects
    // instead reserve their published ID across the entire group.
    const target = JSON.stringify(
      sharedProjectId(repoId) || !project.source
        ? [repoId]
        : [project.source.member_id, project.source.local_repo_id]
    )
    const rows = byTarget.get(target) ?? []
    if (rows.some((row) => row.project.repo_id === repoId)) {
      return conflict()
    }
    rows.push({ raw, project })
    byTarget.set(target, rows)
  }
  return byTarget
}

function hostValues(host: JsonRecord | undefined, fields: readonly string[]) {
  return fields.map((field) => optionalText(host?.[field]))
}

function mergeHosts(base: TeamDirectory, draft: TeamDirectory, latest: unknown, memberId: string) {
  const before = readHosts(base.hosts)
  const after = readHosts(draft.hosts)
  const remote = readHosts(latest)
  if (before.size !== after.size) {
    return conflict()
  }
  for (const [key, host] of before) {
    const updated = after.get(key)
    const allowedFields = key === memberId ? profileFields : [...profileFields, ...hostFields]
    if (
      !updated ||
      !isDeepStrictEqual(hostValues(host, allowedFields), hostValues(updated, allowedFields))
    ) {
      return conflict()
    }
  }

  const oldConfig = hostValues(before.get(memberId), hostFields)
  const newConfig = hostValues(after.get(memberId), hostFields)
  const remoteHost = remote.get(memberId)
  const remoteConfig = hostValues(remoteHost, hostFields)
  if (isDeepStrictEqual(oldConfig, newConfig) || isDeepStrictEqual(remoteConfig, newConfig)) {
    return latest
  }
  if (!isDeepStrictEqual(oldConfig, remoteConfig)) {
    return conflict()
  }
  const updated: JsonRecord = {
    ...(!remoteHost ? after.get(memberId) : remoteHost),
    member_id: memberId
  }
  for (const [index, field] of hostFields.entries()) {
    if (newConfig[index] === undefined) {
      delete updated[field]
    } else {
      updated[field] = newConfig[index]
    }
  }
  remote.set(memberId, updated)
  return [...remote.values()]
}

function projectValues(rows: ProjectRow[]): TeamDirectoryProject[] {
  return rows
    .map((row) => row.project)
    .sort((left, right) => {
      if (left.repo_id === right.repo_id) {
        return 0
      }
      return left.repo_id < right.repo_id ? -1 : 1
    })
}

function mergeProjects(
  base: TeamDirectory,
  draft: TeamDirectory,
  latest: unknown,
  memberId: string,
  requiredProjects: readonly TeamDirectoryProject[]
) {
  const before = readProjects(base.projects)
  const after = readProjects(draft.projects)
  if (!Array.isArray(latest) || !latest.every(isRecord)) {
    return conflict()
  }
  const remote = readProjects(latest)
  // A selected project already present at preview time produces no draft change,
  // but the rest of the batch may only be saved while that registration still exists.
  for (const [target, rows] of readProjects(requiredProjects)) {
    const remoteRows = remote.get(target) ?? []
    for (const { project } of rows) {
      if (
        !remoteRows.some(
          (row) =>
            row.project.repo_id === project.repo_id &&
            isDeepStrictEqual(row.project.source, project.source)
        )
      ) {
        return conflict()
      }
    }
  }
  const replacements = new Map<JsonRecord, JsonRecord | undefined>()
  const added: JsonRecord[] = []
  for (const target of new Set([...before.keys(), ...after.keys()])) {
    const oldRows = before.get(target) ?? []
    const newRows = after.get(target) ?? []
    if (isDeepStrictEqual(projectValues(oldRows), projectValues(newRows))) {
      continue
    }
    const oldProject = oldRows[0]?.project
    const newProject = newRows[0]?.project
    const shared = sharedProjectId((oldProject ?? newProject).repo_id)
    if ([...oldRows, ...newRows].some(({ project }) => project.source?.member_id !== memberId)) {
      return conflict()
    }
    const removal =
      newRows.length < oldRows.length &&
      newRows.every(({ project }) => oldRows.some((old) => isDeepStrictEqual(old.project, project)))
    if (
      !removal &&
      (newRows.length > 1 ||
        (shared && oldProject && newProject) ||
        (newProject && oldRows.some(({ project }) => project.repo_id === newProject.repo_id)))
    ) {
      return conflict()
    }
    const remoteRows = remote.get(target) ?? []
    if (isDeepStrictEqual(projectValues(remoteRows), projectValues(newRows))) {
      continue
    }
    if (!isDeepStrictEqual(projectValues(remoteRows), projectValues(oldRows))) {
      return conflict()
    }
    for (const { raw, project } of remoteRows) {
      if (!removal || !newRows.some((row) => row.project.repo_id === project.repo_id)) {
        replacements.set(raw, undefined)
      }
    }
    if (!removal && newProject) {
      if (remoteRows.length === 1) {
        const { raw } = remoteRows[0]
        const updated = { ...raw, ...newProject, source: raw.source }
        replacements.set(raw, updated)
      } else {
        added.push(newRows[0].raw)
      }
    }
  }
  if (!replacements.size && !added.length) {
    return latest
  }
  return [
    ...latest.flatMap((row) => (replacements.has(row) ? (replacements.get(row) ?? []) : row)),
    ...added
  ]
}

/** Apply the dialog's changes onto the original JSON so unedited fields survive. */
export function mergeTeamDirectory(
  base: TeamDirectory,
  draft: TeamDirectory,
  latest: unknown,
  memberId: string,
  requiredProjects: readonly TeamDirectoryProject[] = []
): unknown {
  const remote: JsonRecord = {
    schema_version: 1,
    identity_source: 'welink-cli',
    team_group_id: base.team_group_id,
    team_space_id: base.team_space_id,
    ...record(latest)
  }
  for (const value of [draft, remote]) {
    if (
      value.schema_version !== 1 ||
      value.identity_source !== 'welink-cli' ||
      value.team_group_id !== base.team_group_id ||
      value.team_space_id !== base.team_space_id
    ) {
      return conflict()
    }
  }
  const hosts = mergeHosts(base, draft, remote.hosts, memberId)
  const projects = mergeProjects(base, draft, remote.projects, memberId, requiredProjects)
  if (hosts === remote.hosts && projects === remote.projects) {
    return latest
  }
  return { ...remote, hosts, projects }
}

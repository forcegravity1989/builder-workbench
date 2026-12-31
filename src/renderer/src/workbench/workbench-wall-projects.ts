import { sharedProjectId, projectPrefix } from '../../../shared/workbench/team-project'
import { isProjectMaterialRepo } from '../../../shared/workbench/project-material'
import type { ProjectGroup } from '../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../shared/repository/repo-types'
import { stripCredentialsFromMessage } from '../../../shared/git/remotes/git-remote-error'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type { ProjectGroupingIndex } from '../../../shared/sidebar-list/sections/project-section-grouping'
import { projectSections } from './project-sections'
import { projectVersionKey } from './project-remote-key'
import { remoteUrlToWebHref, repoLinkLabel } from './wall-repo-links'

export type WallRepoAction = Pick<WallRepoSlot, 'name' | 'href' | 'remoteUrl' | 'hostIds'> & {
  repo?: Repo
}

export function unregisteredRepoAction(repository: string, local = false): WallRepoAction {
  const remoteUrl =
    /^[a-z0-9.-]+(?:\/[\w.-]+)+$/i.test(repository) &&
    !repository.split('/').some((part) => part === '.' || part === '..')
      ? `https://${repository}.git`
      : null
  return {
    name: repository,
    remoteUrl,
    href: remoteUrl && remoteUrlToWebHref(remoteUrl),
    hostIds: local ? [LOCAL_EXECUTION_HOST_ID] : []
  }
}

export type WallRepoSlot = {
  /** 组内成员取实际入组的登记，单仓取主仓。 */
  repoId: string
  repo: Repo
  name: string
  path: string
  /** Display label for the remote (owner/repo or host/path). */
  linkLabel: string
  /** https URL when we can derive one; otherwise null (show path only). */
  href: string | null
  remoteUrl: string | null
  /** 该代码仓注册过的全部执行主机 id(去重,本机在前)。 */
  hostIds: string[]
  /** 本机注册行 id——「删除」只对它提供;仅 Builder 主机注册时为 null(随主机配对管理)。 */
  localRepoId: string | null
}

export type WallProject = {
  /** `group:<id>` or `solo:<identityKey>` */
  key: string
  groupId: string | null
  group?: ProjectGroup | null
  name: string
  /** 激活、版本与管理共用的主仓。群内优先登记来源。 */
  primaryRepoId: string
  /** 全部成员行 id(含各主机注册),用于「当前项目」判定。 */
  repoIds: string[]
  /** 归并后的注册行(跨主机、去重),供名片判据读取与工作树计数。 */
  rows: Repo[]
  /** 来源主机 id(本机在前,其余按注册顺序去重)。 */
  hostIds: string[]
  /** 按代码仓身份去重后的槽:同一仓多主机注册只一槽。 */
  slots: WallRepoSlot[]
}

/** 墙只见当前配对集合内的主机:已删主机的残留行不上墙、不计数(铁律一:可重算)。 */
export type WallHostCatalog = {
  environmentIds: ReadonlySet<string>
}

function rowHostId(repo: Repo): string {
  return getRepoExecutionHostId(repo)
}

function isLocalRow(repo: Repo): boolean {
  return rowHostId(repo) === LOCAL_EXECUTION_HOST_ID
}

/** 行是否属于当前主机目录:runtime 行必须指向仍在配对集合里的环境。 */
export function isWallRowHostCurrent(repo: Repo, hosts: WallHostCatalog): boolean {
  const parsed = parseExecutionHostId(rowHostId(repo))
  // 本机 / SSH 行始终在册;runtime 行只在环境仍配对时在册。
  return parsed?.kind !== 'runtime' || hosts.environmentIds.has(parsed.environmentId)
}

/**
 * 行去重:先按当前主机目录剔除已删主机的残留行(「删除→再添加」重复注册的根因),
 * 再对同一在册主机内的双份注册(同 id 或同路径)只留先入的一行。
 * `hosts` 为 null 时不做环境过滤(测试与本机-only 调用方)。
 */
export function dedupeWallRows(repos: readonly Repo[], hosts: WallHostCatalog | null): Repo[] {
  const seenIdentities = new Set<string>()
  const seenPaths = new Set<string>()
  const rows: Repo[] = []
  for (const repo of repos) {
    if (hosts && !isWallRowHostCurrent(repo, hosts)) {
      continue
    }
    const hostId = rowHostId(repo)
    const identity = `${hostId}::${repo.id}`
    if (seenIdentities.has(identity)) {
      continue
    }
    const trimmedPath = repo.path?.trim()
    const pathKey = trimmedPath ? `${hostId}::${trimmedPath}` : null
    if (pathKey && seenPaths.has(pathKey)) {
      continue
    }
    seenIdentities.add(identity)
    if (pathKey) {
      seenPaths.add(pathKey)
    }
    rows.push(repo)
  }
  return rows
}

export function wallProjectVersionRows(project: WallProject): Repo[] {
  const primary = project.rows[0]
  const identity = projectVersionKey(primary)
  return identity ? project.rows.filter((row) => projectVersionKey(row) === identity) : [primary]
}

function distinctHostIds(repos: readonly Repo[]): string[] {
  const seen = new Set<string>()
  const ordered: string[] = []
  // 本机在前,其余按注册出现顺序。
  const sorted = [...repos].sort((a, b) => Number(isLocalRow(b)) - Number(isLocalRow(a)))
  for (const repo of sorted) {
    const hostId = rowHostId(repo)
    if (!seen.has(hostId)) {
      seen.add(hostId)
      ordered.push(hostId)
    }
  }
  return ordered
}

export function toSlotFromRows(
  rows: readonly Repo[],
  preferred = rows.find(isLocalRow) ?? rows[0]
): WallRepoSlot {
  const remoteUrl = preferred.gitRemoteIdentity?.remoteUrl
    ? stripCredentialsFromMessage(preferred.gitRemoteIdentity.remoteUrl)
    : null
  const localRow = rows.find(isLocalRow)
  return {
    repoId: preferred.id,
    repo: preferred,
    name: preferred.displayName || '未命名仓',
    path: preferred.path,
    linkLabel: repoLinkLabel(preferred),
    href: remoteUrl ? remoteUrlToWebHref(remoteUrl) : null,
    remoteUrl,
    hostIds: distinctHostIds(rows),
    localRepoId: localRow ? localRow.id : null
  }
}

/** 单仓按群登记、本机、目录顺序选主仓。只有个人组卡才读取组内顺序。 */
function sortComponentRows(
  rows: readonly Repo[],
  indexById: Map<string, number>,
  group: ProjectGroup | null,
  registered?: (row: Repo) => boolean
): Repo[] {
  return [...rows].sort((a, b) => {
    const priority = Number(registered?.(b) ?? false) - Number(registered?.(a) ?? false)
    if (priority) {
      return priority
    }
    if (group) {
      const teamDelta =
        Number(a.projectVisibility === 'team') - Number(b.projectVisibility === 'team')
      if (teamDelta) {
        return teamDelta
      }
    }
    const localDelta = Number(isLocalRow(b)) - Number(isLocalRow(a))
    if (localDelta !== 0) {
      return localDelta
    }
    const orderDelta = (a.projectGroupOrder ?? 0) - (b.projectGroupOrder ?? 0)
    if (group && orderDelta !== 0) {
      return orderDelta
    }
    return (indexById.get(rowKey(a)) ?? 0) - (indexById.get(rowKey(b)) ?? 0)
  })
}

const rowKey = (repo: Repo): string => `${rowHostId(repo)}::${repo.id}`
const groupKey = (group: ProjectGroup): string => `${getRepoExecutionHostId(group)}::${group.id}`
const rowGroupKey = (repo: Repo): string => `${rowHostId(repo)}::${repo.projectGroupId}`

export function pairedProjectId(repo: Repo) {
  return repo.kind === 'folder' &&
    !repo.projectGroupId &&
    repo.projectVisibility === 'team' &&
    parseExecutionHostId(rowHostId(repo))?.kind === 'runtime' &&
    repo.workbenchProjectId
    ? sharedProjectId(projectPrefix + repo.workbenchProjectId)
    : null
}

/** Shared-host visibility is only a wall filter, never an execution permission. */
export function isWallRowVisible(repo: Repo): boolean {
  if (isProjectMaterialRepo(repo)) {
    return false
  }
  return (
    parseExecutionHostId(rowHostId(repo))?.kind !== 'runtime' || repo.projectVisibility === 'team'
  )
}

export function wallProjectTypeRows({
  group,
  rows,
  slots
}: Pick<WallProject, 'group' | 'rows' | 'slots'>): Repo[] {
  return group
    ? slots
        .map((slot) => slot.repo)
        .filter(
          (row) =>
            row.projectVisibility !== 'team' &&
            row.projectGroupId === group.id &&
            rowHostId(row) === getRepoExecutionHostId(group)
        )
    : [rows[0]]
}

export function wallProjectVisibility(project: WallProject): 'personal' | 'team' {
  return !project.group && project.rows[0].projectVisibility === 'team' ? 'team' : 'personal'
}

export function buildWallProjects(
  repos: readonly Repo[],
  groups: readonly ProjectGroup[],
  hosts: WallHostCatalog | null = null,
  index?: ProjectGroupingIndex | null,
  registered?: (row: Repo) => boolean
): WallProject[] {
  const rows = dedupeWallRows(repos, hosts)
  const indexById = new Map(rows.map((repo, i) => [rowKey(repo), i]))
  const groupById = new Map(groups.map((group) => [groupKey(group), group]))
  const cards = new Map<
    string,
    { group: ProjectGroup | null; slots: ReturnType<typeof projectSections> }
  >()

  for (const section of projectSections(rows, index)) {
    // 先选主登记。个人组沿用 Orca 的代表仓，团队副本的私人分组不能改变墙卡归属。
    const ordered = sortComponentRows(section.rows, indexById, null, registered)
    const primary = ordered[0]
    const anchor = section.anchor.projectVisibility === 'team' ? primary : section.anchor
    const group =
      primary.projectVisibility !== 'team' && anchor.projectGroupId
        ? (groupById.get(rowGroupKey(anchor)) ?? null)
        : null
    const key = group ? `group:${groupKey(group)}` : `solo:${section.key}`
    const card = cards.get(key) ?? { group, slots: [] }
    card.slots.push({ key: section.key, anchor, rows: ordered })
    cards.set(key, card)
  }

  const projects: WallProject[] = []
  for (const [key, { group, slots }] of cards) {
    const sorted = group
      ? sortComponentRows(
          slots.flatMap((slot) => slot.rows),
          indexById,
          group
        )
      : slots[0].rows
    const rank = new Map(sorted.map((row, i) => [row, i]))
    const members = slots.map(({ anchor, rows }) => {
      rows.sort((a, b) => rank.get(a)! - rank.get(b)!)
      return toSlotFromRows(rows, group ? anchor : rows[0])
    })
    members.sort((a, b) => rank.get(a.repo)! - rank.get(b.repo)!)
    projects.push({
      key,
      groupId: group?.id ?? null,
      group,
      name: group ? group.name : sorted[0].displayName || '未命名项目',
      primaryRepoId: sorted[0].id,
      repoIds: [...new Set(sorted.map((row) => row.id))],
      rows: sorted,
      hostIds: distinctHostIds(sorted),
      slots: members
    })
  }

  // 排序:有组的卡按组 tabOrder/名字在前,其余按组件首行注册顺序。
  const firstIndexOf = (project: WallProject): number =>
    Math.min(...project.rows.map((row) => indexById.get(rowKey(row)) ?? Number.MAX_SAFE_INTEGER))
  projects.sort((a, b) => {
    const ga = a.group
    const gb = b.group
    if (ga && gb) {
      return ga.tabOrder - gb.tabOrder || ga.name.localeCompare(gb.name)
    }
    if (ga && !gb) {
      return -1
    }
    if (!ga && gb) {
      return 1
    }
    return firstIndexOf(a) - firstIndexOf(b)
  })

  return projects
}

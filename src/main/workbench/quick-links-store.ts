/**
 * 常用链接的应用级持久化。
 *
 * 落点是 Orca 用户数据目录里的 `orca-quick-links.json`，按「仓库路径 + connectionId」
 * 键控，因此工作树清理、项目更新、换工作区都不会丢，同一项目的不同工作区共享一份。
 * 保持小 JSON、不引入 sqlite；旧版工作树文件只作为首次迁移来源，导入后保留原样。
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'
import {
  QUICK_LINKS_SCHEMA_VERSION,
  QuickLinksDocumentSchema,
  type QuickLink,
  type QuickLinksLoadResult,
  type QuickLinksProjectRef,
  type QuickLinksSaveRequest
} from '../../shared/workbench/quick-links'

export const QUICK_LINKS_STORE_FILE_NAME = 'orca-quick-links.json'
export const QUICK_LINKS_STORE_SCHEMA_VERSION = 1 as const
/** Read-only migration source inside the project checkout; never written after migration. */
export const LEGACY_QUICK_LINKS_SEGMENTS = ['.bw', 'quick-links.json'] as const

type StoredProjectEntry = {
  schemaVersion: typeof QUICK_LINKS_STORE_SCHEMA_VERSION
  links: QuickLink[]
}

type StoredDocument = {
  schemaVersion: typeof QUICK_LINKS_STORE_SCHEMA_VERSION
  projects: Record<string, unknown>
}

export type QuickLinksStoreOptions = {
  /** Test seam; production resolves the canonical userData directory. */
  storePath?: string
  platform?: NodeJS.Platform
}

export class QuickLinksStoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'QuickLinksStoreError'
  }
}

export function quickLinksStorePath(userDataPath = getCanonicalUserDataPath()): string {
  return join(userDataPath, QUICK_LINKS_STORE_FILE_NAME)
}

export function legacyQuickLinksPath(repoPath: string): string {
  return join(repoPath, ...LEGACY_QUICK_LINKS_SEGMENTS)
}

/**
 * Stable key for one project. Local Windows paths are case-insensitive; remote
 * paths keep their case because the host may be case-sensitive. The tuple is
 * JSON-encoded so a connection id or path containing the separator cannot collide.
 */
export function quickLinksProjectKey(
  project: QuickLinksProjectRef,
  platform: NodeJS.Platform = process.platform
): string {
  const connectionId = project.connectionId?.trim() || null
  let repoPath = project.repoPath.trim().replace(/\\/g, '/')
  while (repoPath.length > 1 && repoPath.endsWith('/')) {
    repoPath = repoPath.slice(0, -1)
  }
  if (!connectionId && platform === 'win32') {
    repoPath = repoPath.toLowerCase()
  }
  return JSON.stringify([connectionId, repoPath])
}

/** Read one project's links; imports the legacy worktree file on first access. */
export function loadQuickLinks(
  project: QuickLinksProjectRef,
  options: QuickLinksStoreOptions = {}
): QuickLinksLoadResult {
  if (!project.repoPath.trim()) {
    return { links: [], corrupt: true, error: '项目路径为空，无法读取常用链接。' }
  }
  const storePath = options.storePath ?? quickLinksStorePath()
  const key = quickLinksProjectKey(project, options.platform)

  let document: StoredDocument
  try {
    document = readStoredDocument(storePath)
  } catch (error) {
    return { links: [], corrupt: true, error: errorMessage(error) }
  }

  if (Object.hasOwn(document.projects, key)) {
    return parseProjectEntry(document.projects[key])
  }
  return migrateLegacyQuickLinks(project, key, storePath)
}

/** Persist one project's links. Throws a readable error instead of dropping data. */
export function saveQuickLinks(
  request: QuickLinksSaveRequest,
  options: QuickLinksStoreOptions = {}
): void {
  const parsed = QuickLinksDocumentSchema.safeParse({
    schemaVersion: QUICK_LINKS_SCHEMA_VERSION,
    links: request.links
  })
  if (!parsed.success) {
    throw new QuickLinksStoreError('常用链接数据无效，未保存。')
  }
  writeProjectEntry(
    options.storePath ?? quickLinksStorePath(),
    quickLinksProjectKey(request, options.platform),
    parsed.data.links
  )
}

function readStoredDocument(storePath: string): StoredDocument {
  if (!existsSync(storePath)) {
    return { schemaVersion: QUICK_LINKS_STORE_SCHEMA_VERSION, projects: {} }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(storePath, 'utf8'))
  } catch {
    throw new QuickLinksStoreError('常用链接数据文件损坏，无法读取；原文件未被覆盖。')
  }
  if (!isPlainObject(parsed) || parsed.schemaVersion !== QUICK_LINKS_STORE_SCHEMA_VERSION) {
    throw new QuickLinksStoreError('常用链接数据文件格式无法识别；原文件未被覆盖。')
  }
  const projects = parsed.projects
  if (!isPlainObject(projects)) {
    throw new QuickLinksStoreError('常用链接数据文件格式无法识别；原文件未被覆盖。')
  }
  return {
    schemaVersion: QUICK_LINKS_STORE_SCHEMA_VERSION,
    projects
  }
}

function parseProjectEntry(raw: unknown): QuickLinksLoadResult {
  const parsed = QuickLinksDocumentSchema.safeParse(raw)
  if (!parsed.success) {
    return { links: [], corrupt: true, error: '这个项目的常用链接数据无法识别；原数据未被覆盖。' }
  }
  return { links: parsed.data.links, corrupt: false }
}

function migrateLegacyQuickLinks(
  project: QuickLinksProjectRef,
  key: string,
  storePath: string
): QuickLinksLoadResult {
  // This process cannot read another host's checkout; remote projects simply start empty.
  if (project.connectionId?.trim()) {
    return { links: [], corrupt: false }
  }
  const legacyPath = legacyQuickLinksPath(project.repoPath)
  if (!existsSync(legacyPath)) {
    return { links: [], corrupt: false }
  }
  let raw: string
  try {
    raw = readFileSync(legacyPath, 'utf8')
  } catch (error) {
    return {
      links: [],
      corrupt: true,
      error: `无法读取旧版 .bw/quick-links.json：${errorMessage(error)}`
    }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {
      links: [],
      corrupt: true,
      error: '旧版 .bw/quick-links.json 不是有效 JSON；原文件保留。'
    }
  }
  const validated = QuickLinksDocumentSchema.safeParse(parsed)
  if (!validated.success) {
    return {
      links: [],
      corrupt: true,
      error: '旧版 .bw/quick-links.json 格式无法识别；原文件保留。'
    }
  }
  try {
    writeProjectEntry(storePath, key, validated.data.links)
  } catch (error) {
    return {
      links: validated.data.links,
      corrupt: false,
      error: `已读取旧版常用链接，但写入应用数据失败：${errorMessage(error)}`
    }
  }
  // The legacy file is deliberately left untouched: deleting user data is worse
  // than a stale copy if app data is ever lost, and git clean can remove it anyway.
  return { links: validated.data.links, corrupt: false, migrated: true }
}

function writeProjectEntry(storePath: string, key: string, links: QuickLink[]): void {
  const document = readStoredDocument(storePath)
  const entry: StoredProjectEntry = { schemaVersion: QUICK_LINKS_STORE_SCHEMA_VERSION, links }
  const next: StoredDocument = {
    schemaVersion: QUICK_LINKS_STORE_SCHEMA_VERSION,
    projects: { ...document.projects, [key]: entry }
  }
  mkdirSync(dirname(storePath), { recursive: true })
  writeFileAtomically(storePath, `${JSON.stringify(next, null, 2)}\n`)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

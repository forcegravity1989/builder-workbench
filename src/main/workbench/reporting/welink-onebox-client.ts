import {
  execCommandInWslOrThrow,
  execLocalPreflightCommandOrThrow
} from '../../ipc/preflight/preflight-command-exec'
import { withSpan } from '../../observability/tracer'
import { quotePosixShell as shellQuote } from '../../../shared/shell/launch/shell-argument-quoting'
import { toLinuxPath } from '../../../shared/file-access/wsl-paths'
import { runPacedWelinkTask } from './welink-cli-pacing'
import { WORKBENCH_REPORT_FOLDER_NAME } from './welink-report-config'

export type WelinkRoute = {
  /** Set when welink-cli was probed inside a WSL distro; absent = local host exec. */
  readonly wslDistro?: string
}

export type WelinkFailureCategory =
  | 'not-installed'
  | 'cli-incompatible'
  | 'auth'
  | 'config'
  | 'rate-limit'
  | 'network'
  | 'file'
  | 'unknown'

const CATEGORY_MESSAGES: Record<WelinkFailureCategory, string> = {
  'not-installed': '未检测到 welink-cli,无法发送;请在 设置 → 集成 安装后重试。',
  'cli-incompatible':
    'Monica 与当前 welink-cli 的命令参数不兼容,请更新 Monica 和 welink-cli;仍失败请联系 Monica 管理员。',
  auth: 'welink-cli 未登录或登录已过期;请运行 welink-cli auth login 后重试。',
  config: 'WeLink 群空间 ID 配置无效(空间不存在或无权限);请联系 Monica 管理员核对上报群空间。',
  'rate-limit': 'WeLink 接口限流,请稍后重试。',
  network: '无法访问 WeLink 内网接口(上报仅内网可达);请检查网络后重试。',
  file: '读取待上传文件失败,请重试。',
  unknown: '发送失败(未识别原因),请稍后重试;仍失败请联系 Monica 管理员。'
}

/** Message is user-facing (category copy); detail is for span causes only. */
export class WelinkReportError extends Error {
  readonly category: WelinkFailureCategory
  readonly detail: string
  constructor(category: WelinkFailureCategory, detail: string) {
    super(CATEGORY_MESSAGES[category])
    this.name = 'WelinkReportError'
    this.category = category
    this.detail = detail.slice(-400)
  }
}

// Uploads need a longer deadline than command discovery.
const WELINK_UPLOAD_TIMEOUT_MS = 90_000
const WELINK_METADATA_TIMEOUT_MS = 30_000
const TRANSIENT_RETRY_DELAYS_MS = [1_000, 2_000, 4_000]
// Cumulative wall-clock budget for retries: only fast transient failures (429,
// DNS/connection refused) get re-run. A slow failure — above all the exec
// timeout, which classifies as `network` — surfaces immediately instead of
// multiplying the worst-case wait (#854: a read is 6+ CLI calls, and the
// renderer awaits the whole round).
const TRANSIENT_RETRY_BUDGET_MS = 20_000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Fast transient failures worth another attempt; everything else is deterministic. */
const TRANSIENT_FAILURE_CATEGORIES: ReadonlySet<WelinkFailureCategory> =
  new Set<WelinkFailureCategory>(['rate-limit', 'network'])

/**
 * What may be re-run for a command that creates server-side state (`folder-new`,
 * `file-upload`): only an explicit rejection. A `network` failure there is
 * ambiguous — the server may already have applied the write and only the
 * response was lost, so re-running could leave a second folder or a second copy
 * of the team directory. Reads and deletes are safe to repeat.
 */
const REJECTED_FAILURE_CATEGORIES: ReadonlySet<WelinkFailureCategory> =
  new Set<WelinkFailureCategory>(['rate-limit'])

/**
 * Whether a failed welink-cli attempt gets re-run: retryable category, retries
 * left, and the round still inside the cumulative budget. `unknown` is excluded
 * on purpose — it currently absorbs deterministic curl/proxy failures (#854),
 * so retrying it would only delay the same verdict.
 */
export function shouldRetryWelinkFailure(
  error: unknown,
  attempt: number,
  elapsedMs: number,
  createsServerSideState = false
): boolean {
  if (!(error instanceof WelinkReportError)) {
    return false
  }
  const retryable = createsServerSideState
    ? REJECTED_FAILURE_CATEGORIES
    : TRANSIENT_FAILURE_CATEGORIES
  return (
    retryable.has(error.category) &&
    attempt < TRANSIENT_RETRY_DELAYS_MS.length &&
    elapsedMs < TRANSIENT_RETRY_BUDGET_MS
  )
}

export function classifyWelinkErrorText(text: string): WelinkFailureCategory {
  if (
    /arguments? (?:were|was) not expected|Run with --help|unknown (?:option|argument|flag)/i.test(
      text
    )
  ) {
    return 'cli-incompatible'
  }
  // Order matters: 429 bodies can embed endpoint URLs; NoSuchUser must stay a
  // config verdict even though it arrives as an auth-shaped 404 body.
  if (/status 429|Frequency Control/i.test(text)) {
    return 'rate-limit'
  }
  if (/This user does not exist|NoSuchUser/i.test(text)) {
    return 'config'
  }
  if (/Cannot open file/i.test(text)) {
    return 'file'
  }
  if (/not authenticated|auth login|EXPIRED|invalid token|token is empty|\b401\b/i.test(text)) {
    return 'auth'
  }
  if (
    /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|getaddrinfo|socket hang up|Timed out running|open\.inner\.welink/i.test(
      text
    )
  ) {
    return 'network'
  }
  return 'unknown'
}

function toWelinkReportError(error: unknown, command: string): WelinkReportError {
  if (error instanceof WelinkReportError) {
    return error
  }
  const { code, stdout, stderr } = (error ?? {}) as {
    code?: string | number
    stdout?: string
    stderr?: string
  }
  const output = [stdout, stderr].filter(Boolean).join('\n').trim()
  const message = error instanceof Error ? error.message : String(error)
  let category: WelinkFailureCategory
  if (code === 'ENOENT') {
    category = 'not-installed'
  } else if (String(code) === '109') {
    category = 'cli-incompatible'
  } else {
    category = classifyWelinkErrorText(`${message}\n${output}`)
  }
  // Process errors echo argv. Identity commands can also return member records in either stream.
  const identityQuery = ['contact detail', 'im query-group-member', 'auth status'].includes(command)
  const fallback = code == null ? category : `${category} (${code})`
  return new WelinkReportError(category, identityQuery ? fallback : output || fallback)
}

export async function runWelinkCli(
  route: WelinkRoute,
  args: string[],
  timeoutMs: number
): Promise<{ stdout: string; stderr: string }> {
  const subcommand = args.slice(0, 2).join(' ')
  return withSpan('workbench.welink.cli', async (span) => {
    span.setAttribute('command', subcommand)
    // #870: record the exact invocation (argv + route) so the diagnostic bundle shows more than
    // the verb, and exit code / raw stderr are readable when a call fails.
    span.setAttribute('cli.argv', ['welink-cli', ...args].join(' '))
    span.setAttribute('cli.route', route.wslDistro ? `wsl:${route.wslDistro}` : 'local')
    try {
      let result: { stdout: string; stderr: string }
      if (route.wslDistro) {
        const command = ['welink-cli', ...args].map((part) => shellQuote(part)).join(' ')
        result = await execCommandInWslOrThrow({ distro: route.wslDistro }, command, timeoutMs)
      } else {
        result = await execLocalPreflightCommandOrThrow('welink-cli', args, { timeoutMs })
      }
      span.setAttribute('cli.exitCode', 0)
      return result
    } catch (error) {
      const reportError = toWelinkReportError(error, subcommand)
      span.setAttribute('status', 'failed')
      span.setAttribute('errorCode', reportError.category)
      const exitCode = (error as { code?: unknown }).code
      if (typeof exitCode === 'number' || typeof exitCode === 'string') {
        span.setAttribute('cli.exitCode', exitCode)
      }
      const stderr = (error as { stderr?: unknown }).stderr
      if (typeof stderr === 'string' && stderr.length > 0) {
        // Keep the raw stderr verbatim (bounded) so the bundle shows what the CLI actually said.
        span.setAttribute('cli.stderr', stderr.slice(-2000))
      }
      span.fail(reportError.detail)
      throw reportError
    }
  })
}

export async function downloadOneboxFile(
  route: WelinkRoute,
  spaceId: string,
  fileId: string,
  outputDirectory: string
): Promise<string> {
  await runWelinkCliWithRetry(
    route,
    [
      'onebox',
      'file-download',
      '--space-id',
      spaceId,
      '--file-id',
      fileId,
      '--output',
      outputDirectory
    ],
    WELINK_UPLOAD_TIMEOUT_MS
  )
  return outputDirectory
}

export async function findOneboxFile(
  route: WelinkRoute,
  spaceId: string,
  name: string
): Promise<OneboxNode | null> {
  const { stdout } = await runWelinkCliWithRetry(
    route,
    [
      'onebox',
      'node-search',
      '--space-id',
      spaceId,
      '--name',
      name,
      '--exact-search',
      '--file-type',
      'file'
    ],
    WELINK_METADATA_TIMEOUT_MS
  )
  const parsed = parseFirstJsonObject(stdout)
  const candidates = Array.isArray(parsed?.files)
    ? parsed.files
    : Array.isArray(parsed?.nodes)
      ? parsed.nodes
      : []
  const candidate = candidates.find((entry) => {
    if (!entry || typeof entry !== 'object') {
      return false
    }
    const record = entry as Record<string, unknown>
    return (record.name ?? record.fileName) === name
  })
  if (!candidate || typeof candidate !== 'object') {
    return null
  }
  const record = candidate as Record<string, unknown>
  const id = normalizeOneboxId(record.id ?? record.fileId ?? record.nodeId)
  return id ? { id, name } : null
}

export async function uploadOneboxFile(
  route: WelinkRoute,
  spaceId: string,
  folderId: string,
  windowsFilePath: string
): Promise<string> {
  const cliPath = route.wslDistro ? toLinuxPath(windowsFilePath) : windowsFilePath
  const { stdout } = await runWelinkCliWithRetry(
    route,
    ['onebox', 'file-upload', '--space-id', spaceId, '--parent', folderId, cliPath],
    WELINK_UPLOAD_TIMEOUT_MS,
    { createsServerSideState: true }
  )
  const fileId = parseUploadedFileId(stdout)
  if (!fileId) {
    throw new WelinkReportError('unknown', 'file-upload printed no File ID')
  }
  return fileId
}

async function withTransientRetry<T>(
  fn: (deadline?: { at: number; error: unknown }) => Promise<T>,
  createsServerSideState: boolean
): Promise<T> {
  const startedAt = Date.now()
  const deadline = startedAt + TRANSIENT_RETRY_BUDGET_MS
  let retry: { at: number; error: unknown } | undefined
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(retry)
    } catch (error) {
      const now = Date.now()
      const delay = TRANSIENT_RETRY_DELAYS_MS[attempt]
      if (
        !shouldRetryWelinkFailure(error, attempt, now - startedAt, createsServerSideState) ||
        now + delay >= deadline
      ) {
        throw error
      }
      await sleep(delay)
      retry = { at: deadline, error }
    }
  }
}

/**
 * runWelinkCli paced against every other call by the shared window budget, with
 * a bounded, spaced retry for transient failures. Retry sits OUTSIDE the paced
 * task so every attempt keeps its own `workbench.welink.cli` span, and each
 * attempt claims its own slot so a backoff sleep never holds up unrelated
 * commands. Exhausted retries re-throw the last error for the normal toast path.
 *
 * Pacing is the cure and retry is only the net underneath it: see
 * welink-cli-pacing.ts for the measured window the budget comes from.
 *
 * Pass `createsServerSideState` for `folder-new` / `file-upload`, which then
 * only re-run on an explicit rejection — see REJECTED_FAILURE_CATEGORIES.
 */
export function runWelinkCliWithRetry(
  route: WelinkRoute,
  args: string[],
  timeoutMs: number,
  options?: { createsServerSideState?: boolean }
): Promise<{ stdout: string; stderr: string }> {
  return withTransientRetry(
    (deadline) =>
      runPacedWelinkTask(() => {
        if (!deadline) {
          return runWelinkCli(route, args, timeoutMs)
        }
        const remainingMs = deadline.at - Date.now()
        if (remainingMs <= 0) {
          throw deadline.error
        }
        return runWelinkCli(route, args, Math.min(timeoutMs, remainingMs))
      }, deadline),
    options?.createsServerSideState === true
  )
}

/** Parse the trailing `File ID: <id>` line of `onebox file-upload` (text-only output). */
export function parseUploadedFileId(stdout: string): string | null {
  const match = stdout.match(/^File ID:\s*([A-Za-z0-9_-]{1,64})\s*$/m)
  return match ? match[1] : null
}

/** Tolerant single-object JSON parse: folder ops print JSON, possibly after progress lines. */
export function parseFirstJsonObject(stdout: string): Record<string, unknown> | null {
  const start = stdout.indexOf('{')
  const end = stdout.lastIndexOf('}')
  if (start === -1 || end <= start) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(stdout.slice(start, end + 1))
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

export type OneboxNode = { id: string; name: string }

// Validate server-supplied IDs before reusing them as CLI arguments.
const SAFE_ONEBOX_ID = /^[A-Za-z0-9_-]{1,64}$/

function normalizeOneboxId(value: unknown): string | null {
  if (
    typeof value !== 'string' &&
    (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
  ) {
    return null
  }
  const id = String(value)
  return SAFE_ONEBOX_ID.test(id) ? id : null
}

export function parseFolderListing(json: Record<string, unknown> | null): {
  folders: OneboxNode[]
} {
  if (!Array.isArray(json?.folders)) {
    throw new WelinkReportError('cli-incompatible', 'folder-list returned no folders array')
  }
  const folders: OneboxNode[] = []
  for (const entry of json.folders) {
    if (typeof entry !== 'object' || entry === null) {
      throw new WelinkReportError('cli-incompatible', 'folder-list returned an invalid folder')
    }
    const record = entry as Record<string, unknown>
    const id = normalizeOneboxId(record.id ?? record.fileId ?? record.folderId ?? record.nodeId)
    const name = record.name ?? record.fileName ?? record.folderName
    // An unreadable existing folder must not be mistaken for an absent destination.
    if (!id || typeof name !== 'string') {
      throw new WelinkReportError(
        'cli-incompatible',
        'folder-list returned an invalid folder identity'
      )
    }
    folders.push({ id, name })
  }
  return { folders }
}

/** Parse the file entries returned alongside folders by `onebox folder-list`. */
export function parseFileListing(json: Record<string, unknown> | null): OneboxNode[] {
  if (!Array.isArray(json?.files)) {
    throw new WelinkReportError('cli-incompatible', 'folder-list returned no files array')
  }
  return json.files.map((entry) => {
    if (typeof entry !== 'object' || entry === null) {
      throw new WelinkReportError('cli-incompatible', 'folder-list returned an invalid file')
    }
    const record = entry as Record<string, unknown>
    const id = normalizeOneboxId(record.id ?? record.fileId ?? record.nodeId)
    const name = record.name ?? record.fileName
    if (!id || typeof name !== 'string') {
      throw new WelinkReportError(
        'cli-incompatible',
        'folder-list returned an invalid file identity'
      )
    }
    return { id, name }
  })
}

export async function listFolder(
  route: WelinkRoute,
  spaceId: string,
  parentId: string,
  stopWhen?: (found: { folders: OneboxNode[]; files: OneboxNode[] }) => boolean
): Promise<{ folders: OneboxNode[]; files: OneboxNode[] }> {
  const folders: OneboxNode[] = []
  const files: OneboxNode[] = []
  let offset = 0
  for (;;) {
    const { stdout } = await runWelinkCliWithRetry(
      route,
      [
        'onebox',
        'folder-list',
        '--space-id',
        spaceId,
        '--folder-id',
        parentId,
        '--limit',
        '20',
        '--offset',
        String(offset)
      ],
      WELINK_METADATA_TIMEOUT_MS
    )
    const parsed = parseFirstJsonObject(stdout)
    const limit = parsed?.limit
    const totalCount = parsed?.totalCount
    if (
      parsed?.offset !== offset ||
      typeof limit !== 'number' ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 20 ||
      typeof totalCount !== 'number' ||
      !Number.isSafeInteger(totalCount) ||
      totalCount < 0 ||
      !Array.isArray(parsed.folders) ||
      !Array.isArray(parsed.files)
    ) {
      throw new WelinkReportError('cli-incompatible', 'folder-list returned invalid pagination')
    }
    folders.push(...parseFolderListing(parsed).folders)
    files.push(...parseFileListing(parsed))
    offset += limit
    if (offset >= totalCount || stopWhen?.({ folders, files })) {
      return { folders, files }
    }
    if (parsed.folders.length + parsed.files.length === 0) {
      throw new WelinkReportError(
        'cli-incompatible',
        'folder-list returned an empty intermediate page'
      )
    }
  }
}

export async function createFolder(
  route: WelinkRoute,
  spaceId: string,
  parentId: string,
  name: string
): Promise<string> {
  const { stdout } = await runWelinkCliWithRetry(
    route,
    ['onebox', 'folder-new', '--space-id', spaceId, '--parent', parentId, '--name', name],
    WELINK_METADATA_TIMEOUT_MS,
    { createsServerSideState: true }
  )
  const parsed = parseFirstJsonObject(stdout)
  const id = normalizeOneboxId(parsed ? (parsed.id ?? parsed.folderId) : undefined)
  if (!id) {
    throw new WelinkReportError('unknown', `folder-new returned no usable id: ${stdout}`)
  }
  return id
}

// One ensured folder per (route, space, name) per process; concurrent submissions share the
// in-flight promise so a burst of reports cannot double-create the folder.
const reportFolderCache = new Map<string, Promise<string>>()

export function ensureReportFolder(
  route: WelinkRoute,
  spaceId: string,
  folderName: string = WORKBENCH_REPORT_FOLDER_NAME
): Promise<string> {
  const cacheKey = `${route.wslDistro ?? ''}::${spaceId}::${folderName}`
  const cached = reportFolderCache.get(cacheKey)
  if (cached) {
    return cached
  }
  const pending = (async () => {
    const listing = await listFolder(route, spaceId, '0')
    const existing = listing.folders.find((folder) => folder.name === folderName)
    if (existing) {
      return existing.id
    }
    return createFolder(route, spaceId, '0', folderName)
  })()
  reportFolderCache.set(cacheKey, pending)
  void pending.catch(() => {
    reportFolderCache.delete(cacheKey)
  })
  return pending
}

/** Upload one file into the report folder; returns the onebox File ID. */
export async function uploadReportFile(
  route: WelinkRoute,
  spaceId: string,
  folderId: string,
  windowsFilePath: string,
  fileName: string
): Promise<string> {
  const cliPath = route.wslDistro ? toLinuxPath(windowsFilePath) : windowsFilePath
  const { stdout } = await runWelinkCliWithRetry(
    route,
    ['onebox', 'file-upload', '--space-id', spaceId, '--parent', folderId, cliPath],
    WELINK_UPLOAD_TIMEOUT_MS,
    { createsServerSideState: true }
  )
  const fileId = parseUploadedFileId(stdout)
  if (!fileId) {
    // Same-content dedupe skips the upload step but still prints the File ID,
    // so a missing id means the output shape changed — surface as unknown.
    throw new WelinkReportError('unknown', `file-upload printed no File ID for ${fileName}`)
  }
  return fileId
}

/** Move a file to the onebox recycle bin (file-remove is not a physical delete). */
export async function removeReportFile(
  route: WelinkRoute,
  spaceId: string,
  fileId: string
): Promise<void> {
  try {
    await runWelinkCliWithRetry(
      route,
      ['onebox', 'file-remove', '--space-id', spaceId, '--file-id', fileId],
      WELINK_METADATA_TIMEOUT_MS
    )
  } catch (error) {
    // A retry after a lost acknowledgement must still finish local receipt cleanup.
    if (error instanceof WelinkReportError && error.detail.includes('This file does not exist.')) {
      return
    }
    throw error
  }
}

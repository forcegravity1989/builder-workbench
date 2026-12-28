import { isProjectMaterialRepo } from '../../shared/workbench/project-material'
import { parseExecutionHostId } from '../../shared/execution-host/execution-host'
import { toLinuxPath } from '../../shared/file-access/wsl-paths'
import type {
  MetricCatalog,
  MetricReading,
  MetricRef,
  MetricScope,
  MetricWindow,
  MetricsPort
} from '../../shared/workbench/metrics'
import {
  createMetricsService,
  type MetricCollectorContext,
  type MetricsHost
} from './metrics/collector-service'
import { traceStderrTail } from './workbench-trace-details'
import { MetricCollectorError } from './metrics/collector-output'
import { decodeMetricDefinitions } from './metrics/definitions'
import { resolveWorkbenchGitExecOptions } from './project-git-routing'
import {
  computeMetricsCheckoutRoot,
  executeMetricCollection,
  fingerprintMetricCollector,
  catchUpMetricsMaintenance,
  readMetricConfiguration,
  METRICS_COLLECT_TIMEOUT_MS,
  type MetricConfigurationSnapshot,
  type MetricProcessOutcome,
  type MetricsExecOptions
} from './metrics/metrics-execution-core'
import {
  decodeSnapshotMetricReading,
  readRepoMetricSnapshots,
  summarizeRepoSnapshots,
  type LoadedRepoSnapshots
} from './metrics/snapshot-reader'
import {
  createWorkbenchWorkspaceResolver,
  nativeWorkbenchWorkspaceHost,
  type WorkbenchWorkspaceTarget
} from './workspace-resolver'
import { WorkspaceScopeError } from './workspace-scope-error'

export type MetricsConfigurationRequest = {
  /** Wire name predates the trunk unification; carries the pinned worktreeBaseRef. */
  adoptedRef: string | null
  configurationCommit?: string
}
export type MetricsFingerprintRequest = { configurationCommit: string; run: string[] }
export type MetricsCollectRequest = {
  checkoutRoot: string
  configurationCommit: string
  run: string[]
  args: string[]
  env: Record<string, string>
  timeoutMs: number
}
/** POSIX shells and cmd.exe report a command/interpreter they cannot find with these. */
const COMMAND_NOT_FOUND_EXITS: ReadonlySet<number> = new Set([127, 9009])

export type MetricsOperationRequest =
  | { operation: 'configuration'; request: MetricsConfigurationRequest }
  | { operation: 'fingerprint'; request: MetricsFingerprintRequest }
  | { operation: 'collect'; request: MetricsCollectRequest }

async function runLocalOperation(
  repoPath: string,
  execOptions: MetricsExecOptions,
  operation: MetricsOperationRequest
): Promise<unknown> {
  switch (operation.operation) {
    case 'configuration':
      return readMetricConfiguration({
        repoPath,
        execOptions,
        pinnedRef: operation.request.adoptedRef,
        configurationCommit: operation.request.configurationCommit
      })
    case 'fingerprint':
      return fingerprintMetricCollector({ repoPath, execOptions, ...operation.request })
    case 'collect':
      return executeMetricCollection({ repoPath, execOptions, ...operation.request })
  }
}

export async function executeMetricsOperation(
  target: WorkbenchWorkspaceTarget,
  execOptions: MetricsExecOptions,
  operation: MetricsOperationRequest
): Promise<unknown> {
  if (parseExecutionHostId(target.hostId)?.kind !== 'local') {
    throw new WorkspaceScopeError('invalid-scope', '请通过 Orca 共享主机连接项目所在电脑后采集指标')
  }
  return runLocalOperation(target.repoPath, execOptions, operation)
}
export function interpretOutcome(
  outcome: MetricProcessOutcome,
  timeoutMs: number
): { stdout: string } {
  if (outcome.timedOut) {
    throw new MetricCollectorError(
      'collector-timeout',
      `采集脚本超过 ${Math.round(timeoutMs / 1000)} 秒未结束，已终止`
    )
  }
  if (outcome.outputTruncated) {
    throw new MetricCollectorError('output-truncated', '采集输出超出上限被截断，本次读数不可用')
  }
  if (outcome.code !== 0) {
    const detail = traceStderrTail(outcome.stderr)
    if (outcome.code !== null && COMMAND_NOT_FOUND_EXITS.has(outcome.code)) {
      // The interpreter/command never ran (e.g. Windows `python3` Store alias
      // exits 9009). Surface an actionable reason instead of a raw exit code. #838
      throw new MetricCollectorError(
        'collector-interpreter-missing',
        `找不到采集脚本的解释器或命令${detail ? `：${detail}` : ''}。请确认所需解释器或命令（如 Python 3）已安装并在 PATH 中可用。`
      )
    }
    throw new MetricCollectorError(
      'collector-failed',
      `采集脚本以 ${outcome.code ?? outcome.signal ?? '未知方式'} 结束${detail ? `：${detail}` : ''}`
    )
  }
  return { stdout: outcome.stdout }
}

export function nativeMetricsHost(runtime: {
  listRepos: Parameters<typeof nativeWorkbenchWorkspaceHost>[0]['listRepos']
  showManagedWorktree: Parameters<typeof nativeWorkbenchWorkspaceHost>[0]['showManagedWorktree']
  listProjects: Parameters<typeof resolveWorkbenchGitExecOptions>[0]['listProjects']
}): MetricsHost {
  const resolver = createWorkbenchWorkspaceResolver(nativeWorkbenchWorkspaceHost(runtime))
  const snapshotCache = new Map<string, Promise<LoadedRepoSnapshots>>()
  const loadSnapshots = (
    repoPath: string,
    commit: string,
    execOptions: MetricsExecOptions,
    forceReload = false
  ): Promise<LoadedRepoSnapshots> => {
    const cacheKey = `${repoPath}\0${commit}`
    if (forceReload) {
      snapshotCache.delete(cacheKey)
    }
    let cached = snapshotCache.get(cacheKey)
    if (!cached) {
      cached = readRepoMetricSnapshots({ repoPath, commit, execOptions }).catch((error) => {
        snapshotCache.delete(cacheKey)
        throw error
      })
      snapshotCache.set(cacheKey, cached)
    }
    return cached
  }
  return {
    async catalog(scope: MetricScope): Promise<MetricCatalog> {
      const { target, repo } = await resolver.resolve(scope)
      const execOptions = resolveWorkbenchGitExecOptions(runtime, repo)
      const adoptedRef = repo.worktreeBaseRef?.trim() || null
      const host = parseExecutionHostId(target.hostId)
      let snapshot: MetricConfigurationSnapshot
      if (host?.kind === 'local') {
        // Shared documents are reconciled by project sync, including untracked drafts.
        if (!isProjectMaterialRepo(repo)) {
          const probe = (await executeMetricsOperation(target, execOptions, {
            operation: 'configuration',
            request: { adoptedRef }
          })) as MetricConfigurationSnapshot
          await catchUpMetricsMaintenance({
            repoPath: target.repoPath,
            baselineCommit: probe.dataCommit,
            execOptions
          })
        }
        snapshot = await readMetricConfiguration({
          repoPath: target.repoPath,
          execOptions,
          pinnedRef: adoptedRef,
          previewMaintenanceWorktree: true
        })
      } else {
        snapshot = await readMetricConfiguration({
          repoPath: target.repoPath,
          execOptions,
          pinnedRef: adoptedRef
        })
      }
      const { features, definitions, problems } = decodeMetricDefinitions(
        snapshot.toml,
        snapshot.configurationCommit
      )
      const loadedSnapshots = await loadSnapshots(
        target.repoPath,
        snapshot.dataCommit,
        execOptions,
        true
      )
      return {
        scope,
        configurationCommit: snapshot.configurationCommit,
        configurationRef: snapshot.configurationRef,
        draft: snapshot.draft ?? null,
        timezone: snapshot.timezone,
        features,
        definitions,
        problems,
        snapshots: summarizeRepoSnapshots(loadedSnapshots, definitions)
      }
    },
    async readSnapshot(
      scope: MetricScope,
      ref: MetricRef,
      window: MetricWindow,
      options?: { forceReload?: boolean }
    ): Promise<MetricReading> {
      const { target, repo } = await resolver.resolve(scope)
      const execOptions = resolveWorkbenchGitExecOptions(runtime, repo)
      const adoptedRef = repo.worktreeBaseRef?.trim() || null
      const configSnapshot = await readMetricConfiguration({
        repoPath: target.repoPath,
        execOptions,
        pinnedRef: adoptedRef,
        configurationCommit: ref.configurationCommit
      })
      const { definitions } = decodeMetricDefinitions(
        configSnapshot.toml,
        configSnapshot.configurationCommit
      )
      const definition = definitions.find((entry) => entry.ref.name === ref.name)
      if (!definition) {
        return {
          status: 'unknown',
          reason: { code: 'definition-changed', message: '该配置修订中不存在所引用的指标定义' }
        }
      }
      const loaded = await loadSnapshots(
        target.repoPath,
        configSnapshot.dataCommit,
        execOptions,
        options?.forceReload === true
      )
      return decodeSnapshotMetricReading({
        definition,
        window,
        loaded,
        dataTarget: {
          repository: scope.repoId,
          commit: configSnapshot.dataCommit,
          hostId: target.hostId
        },
        source: `${scope.repoId}@${configSnapshot.dataCommit}`
      })
    },
    async prepare(scope: MetricScope, ref: MetricRef): Promise<MetricCollectorContext> {
      const { target, repo, reauthorize } = await resolver.resolve(scope)
      const execOptions = resolveWorkbenchGitExecOptions(runtime, repo)
      const adoptedRef = repo.worktreeBaseRef?.trim() || null
      const snapshot = (await executeMetricsOperation(target, execOptions, {
        operation: 'configuration',
        request: { adoptedRef, configurationCommit: ref.configurationCommit }
      })) as MetricConfigurationSnapshot
      const { definitions } = decodeMetricDefinitions(snapshot.toml, snapshot.configurationCommit)
      const definition = definitions.find((entry) => entry.ref.name === ref.name)
      if (!definition) {
        throw new MetricCollectorError('definition-changed', '该配置修订中不存在所引用的指标定义')
      }
      const collectorRevision = (await executeMetricsOperation(target, execOptions, {
        operation: 'fingerprint',
        request: { configurationCommit: ref.configurationCommit, run: [...definition.collect.run] }
      })) as string
      const dataTarget = {
        repository: scope.repoId,
        commit: snapshot.dataCommit,
        hostId: target.hostId
      }
      const checkoutRoot = computeMetricsCheckoutRoot(repo.path, repo.worktreeBasePath)
      const wslGuestDataRoot = execOptions.wslDistro ? toLinuxPath(repo.path) : repo.path
      return {
        definition,
        collectorRevision,
        source: `${scope.repoId}@${ref.configurationCommit}`,
        dataTarget,
        async run(args, timezone) {
          await reauthorize()
          const outcome = (await executeMetricsOperation(target, execOptions, {
            operation: 'collect',
            request: {
              checkoutRoot,
              configurationCommit: ref.configurationCommit,
              run: [...definition.collect.run],
              args: [...args],
              env: {
                BW_METRICS_TIMEZONE: timezone,
                BW_METRICS_DATA_ROOT: wslGuestDataRoot,
                BW_METRICS_DATA_COMMIT: dataTarget.commit
              },
              timeoutMs: METRICS_COLLECT_TIMEOUT_MS
            }
          })) as MetricProcessOutcome
          return interpretOutcome(outcome, METRICS_COLLECT_TIMEOUT_MS)
        }
      }
    }
  }
}

// The service owns the read-through cache and in-flight deduplication, so one
// instance must outlive individual RPC calls; the runtime object is the stable key.
const services = new WeakMap<object, MetricsPort>()

export function nativeMetricsService(
  runtime: Parameters<typeof nativeMetricsHost>[0]
): MetricsPort {
  let service = services.get(runtime)
  if (!service) {
    service = createMetricsService(nativeMetricsHost(runtime))
    services.set(runtime, service)
  }
  return service
}

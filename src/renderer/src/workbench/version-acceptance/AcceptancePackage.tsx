import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { ErrorDetails } from '../error-feedback'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, Plus } from 'lucide-react'
import { track } from '@/diagnostics/telemetry/telemetry'
import type { MetricScope } from '../../../../shared/workbench/metrics'
import type {
  PackageLatest,
  PackagePipelinePort
} from '../../../../shared/workbench/package-pipeline'
import { BoardActionButton } from '../board-ui'

type BusyKind = 'list' | 'latest' | 'launch' | 'download'

const BUSY_LABEL: Record<BusyKind, string> = {
  list: '正在读取流水线列表…',
  latest: '正在读取最新包…',
  launch: '正在启动流水线…',
  download: '正在下载制品包…'
}

// 列表与最新包在挂载时并行读取，状态文本按这个优先级显示最早未完成者。
const PENDING_ORDER: readonly BusyKind[] = ['list', 'latest', 'launch', 'download']

// 当前验收范围就是 gtsllm-dfx 服务；预选它让最新包读取与流水线列表并行
// 开始，而不是等列表落地。列表加载后若不含它，选择框回退到第一条真实流水线。
const DEFAULT_PIPELINE = 'gtsllm-dfx'
const AUTO_REFRESH_MS = 60_000

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 出包区块：流水线选择与启动、最新制品包读取与下载。所有操作直连
 * CloudDragon；最新包每分钟静默刷新一次，启动受理后由下一次刷新带出
 * 新包。onLatestChange 上报真实包数据供「验收准备」区回显与部署按钮门控；
 * 界面不渲染灯（v10 起出包灯随旅程灯一并退役）。
 * 本区块嵌在 prepare 区内，自身不是四区导航的定位目标，故不接 sectionRef。
 */
export function AcceptancePackage({
  port,
  scope,
  onLatestChange
}: {
  port: PackagePipelinePort
  scope: MetricScope
  onLatestChange?: (latest: PackageLatest | null) => void
}) {
  const [pipelines, setPipelines] = useState<string[]>([])
  const [pipeline, setPipeline] = useState(DEFAULT_PIPELINE)
  const [latest, setLatest] = useState<PackageLatest | null>(null)
  const [busy, setBusy] = useState<BusyKind | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const listSeq = useRef(0)
  const latestSeq = useRef(0)
  const pendingRef = useRef(new Set<BusyKind>())
  const pollPendingRef = useRef(false)

  /** 并行加载时多个动作同时在飞：busy 显示最早未完成者，避免先完成者把状态清空。 */
  const markBusy = useCallback((kind: BusyKind, on: boolean) => {
    if (on) {
      pendingRef.current.add(kind)
    } else {
      pendingRef.current.delete(kind)
    }
    const next = pendingRef.current.size > 0
    setBusy(
      next ? (PENDING_ORDER.find((pending) => pendingRef.current.has(pending)) ?? null) : null
    )
  }, [])

  useEffect(() => {
    const seq = ++listSeq.current
    markBusy('list', true)
    setError(null)
    port
      .list({ scope })
      .then((catalog) => {
        if (seq !== listSeq.current) {
          return
        }
        setPipelines(catalog.pipelines)
        setPipeline((current) =>
          current && catalog.pipelines.includes(current) ? current : (catalog.pipelines[0] ?? '')
        )
      })
      .catch((reason: unknown) => {
        if (seq === listSeq.current) {
          setError(errorText(reason))
        }
      })
      .finally(() => {
        if (seq === listSeq.current) {
          markBusy('list', false)
        }
      })
  }, [port, scope, markBusy])

  useEffect(() => {
    if (!pipeline) {
      setLatest(null)
      onLatestChange?.(null)
      return
    }
    const seq = ++latestSeq.current
    markBusy('latest', true)
    setError(null)
    port
      .latest({ scope, pipeline })
      .then((value) => {
        if (seq !== latestSeq.current) {
          return
        }
        setLatest(value)
        onLatestChange?.(value)
      })
      .catch((reason: unknown) => {
        if (seq === latestSeq.current) {
          setError(errorText(reason))
        }
      })
      .finally(() => {
        if (seq === latestSeq.current) {
          markBusy('latest', false)
        }
      })
  }, [port, scope, pipeline, onLatestChange, markBusy])

  /** 每分钟静默刷新：不占 busy、不打扰操作；失败保留旧数据并如实报错。 */
  const pollLatest = useCallback(async () => {
    if (!pipeline || pollPendingRef.current || pendingRef.current.size > 0) {
      return
    }
    const seq = latestSeq.current
    pollPendingRef.current = true
    try {
      const value = await port.latest({ scope, pipeline })
      if (seq !== latestSeq.current) {
        return
      }
      setLatest(value)
      onLatestChange?.(value)
      setError(null)
    } catch (reason: unknown) {
      if (seq === latestSeq.current) {
        setError(errorText(reason))
      }
    } finally {
      pollPendingRef.current = false
    }
  }, [port, scope, pipeline, onLatestChange])

  useEffect(() => {
    if (!pipeline) {
      return
    }
    const stopPolling = installWindowVisibilityInterval({
      run: () => void pollLatest(),
      intervalMs: AUTO_REFRESH_MS
    })
    return stopPolling
  }, [pipeline, pollLatest])

  const runAction = async (kind: BusyKind, action: () => Promise<void>): Promise<void> => {
    markBusy(kind, true)
    setError(null)
    setNotice(null)
    try {
      await action()
    } catch (reason: unknown) {
      setError(errorText(reason))
    } finally {
      markBusy(kind, false)
    }
  }

  const onLaunch = () =>
    runAction('launch', async () => {
      // 结果层埋点（#687）：outcome 只记受理成败，流水线运行结果由最新包
      // 刷新带回，不进遥测；流水线名等自由文本不上报。
      try {
        await port.launch({ scope, pipeline })
        track('bw_package_build', { outcome: 'launched' })
        setNotice('流水线已启动，运行约需几分钟；最新包信息每分钟自动刷新。')
      } catch (reason) {
        track('bw_package_build', { outcome: 'failed' })
        throw reason
      }
    })

  const onDownload = () =>
    runAction('download', async () => {
      const directory = await window.api.shell.pickDirectory({})
      if (!directory) {
        return
      }
      const receipt = await port.download({ scope, pipeline, directory })
      const megabytes = Math.round((receipt.bytes / (1024 * 1024)) * 10) / 10
      setNotice(`已保存：${receipt.file}（${megabytes} MB）`)
    })

  return (
    <section aria-label="出包" className="va-pkg">
      <div className="va-pkg-toolbar">
        <label className="va-pkg-pipeline-label" htmlFor="va-pkg-pipeline">
          流水线
        </label>
        <select
          id="va-pkg-pipeline"
          aria-label="流水线名称"
          value={pipeline}
          disabled={busy !== null || pipelines.length === 0}
          onChange={(event) => setPipeline(event.target.value)}
        >
          {pipeline && !pipelines.includes(pipeline) && <option>{pipeline}</option>}
          {pipelines.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <BoardActionButton
          disabled={busy !== null || !pipeline}
          title={pipeline ? undefined : '暂无可出包的流水线；核对项目远端与权限'}
          onClick={onLaunch}
        >
          <Plus size={14} aria-hidden="true" /> 出包
        </BoardActionButton>
        <BoardActionButton
          disabled={busy !== null || !latest}
          title={latest ? undefined : '尚无制品包；先出包'}
          onClick={onDownload}
        >
          <Download size={14} aria-hidden="true" /> 下载
        </BoardActionButton>
      </div>
      {busy && (
        <p className="va-pkg-status" role="status">
          {BUSY_LABEL[busy]}
        </p>
      )}
      {error && (
        <ErrorDetails className="va-error" summary="制品包操作未完成 · 查看详情" detail={error} />
      )}
      {notice && (
        <p className="va-notice" role="status">
          {notice}
        </p>
      )}
      {latest ? (
        <dl className="va-pkg-list">
          <dt>项目名称</dt>
          <dt>版本号</dt>
          <dt>创建时间</dt>
          <dt>包文件</dt>
          <dd title={latest.project}>{latest.project}</dd>
          <dd className="va-pkg-mono" title={latest.version}>
            {latest.version}
          </dd>
          <dd title={latest.created}>{latest.created}</dd>
          <dd className="va-pkg-mono" title={latest.files.join('、')}>
            {latest.files.join('、')}
          </dd>
        </dl>
      ) : (
        !busy && !error && <p className="va-pkg-empty">该服务暂无制品包。</p>
      )}
    </section>
  )
}

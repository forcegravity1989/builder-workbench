import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useCallback, useEffect, useMemo } from 'react'
import { metricProblemText, type MetricCatalog } from '../../../shared/workbench/metrics'
import { nativeMetricsPort } from './metrics-port'
import {
  readAllMetricReadings,
  refreshMetricReadings,
  type OverviewReadResult
} from './overview-metric-readings'
import type { NativeWorkspaceScope } from './version-cycle/native-workspace'
import type { ZoneGranularity } from './overview-zone-series'
import type { MetricCollectionFailure } from './metrics/metric-failure-guidance'
import { createSnapshotCache, useSnapshotCache } from './snapshot-cache'

const cache = createSnapshotCache(() => ({
  catalog: null as MetricCatalog | null,
  readings: {} as Partial<Record<ZoneGranularity, OverviewReadResult>>,
  pendingReadings: null as ReadonlySet<string> | null,
  anchor: new Date().toISOString(),
  loaded: false,
  busy: false,
  refreshing: false,
  catalogError: null as string | null
}))

export function useOverviewMetricCollection(args: {
  baseScope: NativeWorkspaceScope | null
  baseWorktreeId: string | null
  identity: string
  granularity: ZoneGranularity
  /** Re-read the maintenance worktree file while this view stays open. */
  watch?: boolean
}) {
  const { baseScope, baseWorktreeId, identity, granularity, watch = false } = args
  const key = JSON.stringify([identity, baseWorktreeId])
  const entry = useMemo(() => cache(key), [key])
  const snapshot = useSnapshotCache(entry)
  /**
   * initial: first read, short-circuits once loaded.
   * reload: in-place re-read after「更新代码」— persisted readings are re-read
   *   under the new trunk HEAD and only real gaps get collected; old values
   *   stay visible while busy.
   * recollect: the「刷新业务指标」button — forces a real collection run.
   */
  const load = useCallback(
    (mode: 'initial' | 'reload' | 'recollect' = 'initial') => {
      if (!baseScope || !baseWorktreeId || entry.pending) {
        return
      }
      // Returning to the overview re-reads the catalog, including an unsaved
      // file in the metrics maintenance worktree. A new commit reloads
      // readings; a draft-only edit updates the board and leaves readings.
      if (mode === 'initial' && entry.read().loaded) {
        const scope = {
          repoId: baseScope.repoId,
          worktreeId: baseWorktreeId,
          hostId: baseScope.hostId
        }
        const owner = baseScope.runtimeOwnerEnvironmentId
        entry.pending = (async () => {
          let handedOff = false
          try {
            const catalog = await nativeMetricsPort(owner).list(scope)
            const current = entry.read().catalog
            if (catalog.configurationCommit !== current?.configurationCommit) {
              handedOff = true
              entry.pending = null
              load('reload')
            } else if (entry.read().catalogError || catalog.draft !== current?.draft) {
              entry.publish({
                ...entry.read(),
                catalog,
                catalogError: null
              })
            }
          } catch (error) {
            entry.publish({ ...entry.read(), catalogError: `指标读取失败：${String(error)}` })
          } finally {
            if (!handedOff) {
              entry.pending = null
            }
          }
        })()
        return
      }
      const scope = {
        repoId: baseScope.repoId,
        worktreeId: baseWorktreeId,
        hostId: baseScope.hostId
      }
      const owner = baseScope.runtimeOwnerEnvironmentId
      const now = new Date().toISOString()
      entry.publish({
        ...entry.read(),
        busy: true,
        refreshing: mode === 'recollect',
        pendingReadings: null
      })
      entry.pending = (async () => {
        try {
          const catalog = await nativeMetricsPort(owner).list(scope)
          const readings: Partial<Record<ZoneGranularity, OverviewReadResult>> = {}
          const oldReadings = entry.read().readings
          const order: ZoneGranularity[] = [granularity, granularity === 'day' ? 'week' : 'day']
          const pendingReadings = new Set(catalog.definitions.map((def) => def.ref.definitionHash))
          const northKey = catalog.definitions.find((def) => def.role === 'north_star')?.ref
            .definitionHash
          const publish = (pending = entry.read().pendingReadings) => {
            entry.publish({
              ...entry.read(),
              catalog,
              readings: { ...oldReadings, ...readings },
              pendingReadings: pending,
              anchor: now,
              catalogError: null
            })
          }
          const reportReading = (
            key: string,
            value: OverviewReadResult['map'][string],
            problem?: string
          ) => {
            const partial = readings[granularity]
            readings[granularity] = {
              map: { ...partial?.map, [key]: value },
              north: key === northKey ? value : (partial?.north ?? null),
              problems: [...(partial?.problems ?? []), ...(problem ? [problem] : [])]
            }
            pendingReadings.delete(key)
            publish(new Set(pendingReadings))
          }
          if (mode === 'initial') {
            publish(new Set(pendingReadings))
          }
          for (const grain of order) {
            const request = {
              scope,
              owner,
              catalog,
              granularity: grain,
              now,
              onReading: mode === 'initial' && grain === granularity ? reportReading : undefined
            }
            const previous =
              mode === 'recollect' ? oldReadings[grain] : await readAllMetricReadings(request)
            if (mode !== 'recollect') {
              readings[grain] = previous
              publish()
            }
            readings[grain] = await refreshMetricReadings({
              ...request,
              previous,
              onlyMissing: mode !== 'recollect',
              sharedNorth: grain === order[1] ? readings[order[0]]?.north : undefined
            })
            publish()
          }
        } catch (error) {
          entry.publish({
            ...entry.read(),
            pendingReadings: null,
            catalogError: `指标读取失败：${String(error)}`
          })
        } finally {
          entry.pending = null
          entry.publish({ ...entry.read(), loaded: true, busy: false, refreshing: false })
        }
      })()
    },
    [baseScope, baseWorktreeId, entry, granularity]
  )
  useEffect(() => {
    load()
  }, [load])
  useEffect(() => {
    if (!watch || !baseScope || !baseWorktreeId) {
      return
    }
    const scope = {
      repoId: baseScope.repoId,
      worktreeId: baseWorktreeId,
      hostId: baseScope.hostId
    }
    const owner = baseScope.runtimeOwnerEnvironmentId
    const tick = () => {
      if (entry.pending || !entry.read().loaded) {
        return
      }
      void nativeMetricsPort(owner)
        .list(scope)
        .then((catalog) => {
          const current = entry.read().catalog
          if (catalog.configurationCommit !== current?.configurationCommit) {
            load('reload')
            return
          }
          if (entry.read().catalogError || catalog.draft !== current?.draft) {
            entry.publish({
              ...entry.read(),
              catalog,
              catalogError: null
            })
          }
        })
        .catch(() => {
          // The board keeps the last catalog; the next tick tries again.
        })
    }
    const stopPolling = installWindowVisibilityInterval({
      run: tick,
      intervalMs: 2000
    })
    return stopPolling
  }, [watch, baseScope, baseWorktreeId, entry, load])
  const reading = snapshot.readings[granularity]
  const failures: MetricCollectionFailure[] = Object.entries(reading?.map ?? {}).flatMap(
    ([key, result]) => {
      if (result?.status !== 'error') {
        return []
      }
      const definition = snapshot.catalog?.definitions.find(
        (item) => item.ref.definitionHash === key
      )
      return [{ name: definition?.name, reason: result.reason }]
    }
  )
  return {
    ...snapshot,
    zoneReadings: reading?.map ?? {},
    failures,
    problems: [
      ...(snapshot.catalogError ? [snapshot.catalogError] : []),
      ...(snapshot.catalog?.problems.map(metricProblemText) ?? []),
      ...(reading?.problems ?? [])
    ],
    reloadCatalog: () => load('reload'),
    refreshReadings: () => load('recollect')
  }
}
